/**
 * Anyline Web SDK Demo
 *
 * This demo showcases recommended patterns for integrating the Anyline Web SDK.
 *
 * @see https://documentation.anyline.com/web-sdk-component/latest/
 */

const rootElement = document.getElementById('root');
const ANYLINE_PATH = '../anylinejs';

/**
 * SDK State enum mirrors the internal SDK states.
 * Tracking state prevents calling methods at inappropriate times
 * (e.g., resumeScanning when already scanning).
 */
const SDK_STATES = {
  UNINITIALIZED: 'uninitialized',
  INITIALIZED: 'initialized',
  SCANNING: 'scanning',
  PAUSED: 'paused',
  STOPPED: 'stopped',
  DISPOSED: 'disposed',
};

let anylineInstance = null;
let flipFramesLeftRight = false;
let flipFramesTopBottom = false;
let flipPreviewTopBottom = false;
let isFlashOn = false;
let currentPreset = 'tin';
let currentState = SDK_STATES.UNINITIALIZED;

// cancelOnResult of the running instance, as merged from the preset
let cancelOnResult = true;
// Set when the demo paused scanning to show a result, so only that pause is resumed
let pausedForResult = false;

// Feature support flags (detected at runtime)
let supportsRefocus = false;
let supportsFlash = false;

/**
 * UI Feedback configurations provide real-time guidance to users during scanning.
 *
 */
function getUiFeedbackConfig(preset) {
  const tinFeedbackConfig = {
    dynamic: globalThis.anylinejs.uiFeedbackPresets.tin,
    static: {
      instructionText: `Please make sure the entire ${preset === 'tin' ? 'TIN' : 'DOT number'} is inside the cutout.`,
    },
  };

  const configs = {
    tin: tinFeedbackConfig,
    tin_dot: tinFeedbackConfig,
    vin_with_user_guidance: {
      dynamic: globalThis.anylinejs.uiFeedbackPresets.vin,
      static: {
        instructionText:
          'Please make sure the entire VIN is inside the cutout.',
      },
    },
  };

  return configs[preset];
}

/**
 * Centralized error handler with specific handling for SDK exception types.
 *
 * @param {Error} error - The error to handle
 * @returns {Object} - Object with title and message for display
 */
function handleError(error) {
  console.error('[Anyline Demo]', error);

  // Check for SDK-specific exception types
  // These are exported from the SDK and available on window.anylinejs

  const sdkErrors = globalThis.anylinejs || {};
  const {
    AnylineError,
    CameraStreamError,
    DisposedError,
    OnlyAndroidChromeError,
    LicenseParseError,
    MediaDevicesError,
    PresetNotFoundError,
  } = sdkErrors;

  if (LicenseParseError && error instanceof LicenseParseError) {
    return {
      title: 'License Error',
      message:
        'The license key is invalid or malformed. Please check your license configuration.',
    };
  }

  if (CameraStreamError && error instanceof CameraStreamError) {
    return {
      title: 'Camera Error',
      message:
        'Could not access the camera. Please ensure:\n' +
        '1. Camera permissions are granted\n' +
        '2. No other application is using the camera\n' +
        '3. You are using HTTPS (required for camera access)',
    };
  }

  if (OnlyAndroidChromeError && error instanceof OnlyAndroidChromeError) {
    return {
      title: 'Feature Not Supported',
      message:
        'This feature is not supported on your current browser or device.\n' +
        'Some features like flash and refocus require Chrome on Android or Safari 18.4+.',
    };
  }

  if (DisposedError && error instanceof DisposedError) {
    return {
      title: 'Instance Disposed',
      message:
        'The SDK instance has been disposed. Please reinitialize by selecting a use case.',
    };
  }

  if (MediaDevicesError && error instanceof MediaDevicesError) {
    return {
      title: 'Secure Context Required',
      message:
        'Camera access requires HTTPS. Please ensure you are accessing this page over a secure connection.',
    };
  }

  if (PresetNotFoundError && error instanceof PresetNotFoundError) {
    return {
      title: 'Invalid Preset',
      message: error.message,
    };
  }

  // Handle browser-native DOMExceptions
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError') {
      return {
        title: 'Permission Denied',
        message:
          'Camera permission was denied. Please allow camera access in your browser settings and reload the page.',
      };
    }
    if (error.name === 'NotFoundError') {
      return {
        title: 'No Camera Found',
        message:
          'No camera device was found. Please connect a camera and try again.',
      };
    }
    if (error.name === 'NotReadableError') {
      return {
        title: 'Camera In Use',
        message:
          'The camera is already in use by another application. Please close other apps using the camera.',
      };
    }
  }

  if (AnylineError && error instanceof AnylineError) {
    return {
      title: 'SDK Error',
      message: error.message || 'An SDK error occurred.',
    };
  }

  // Generic fallback with error code if available
  const errorCode = error.message?.match(/Error (\d+):/)?.[1];
  return {
    title: 'Error' + (errorCode ? ` (${errorCode})` : ''),
    message: error.message || 'An unexpected error occurred.',
  };
}

/**
 * Returns the SDK state if available, otherwise the tracked state.
 *
 * @returns {string}
 */
function getEffectiveState() {
  if (anylineInstance && typeof anylineInstance.getState === 'function') {
    try {
      return anylineInstance.getState();
    } catch {
      return currentState;
    }
  }
  return currentState;
}

/**
 * Updates the current SDK state and synchronizes UI.
 *
 * @param {string} newState - One of SDK_STATES values
 */
function updateState(newState) {
  currentState = newState;
  updateStateUI();
  updateButtonStates();
}

/**
 * Updates the state indicator in the sidebar.
 */
function updateStateUI() {
  const indicator = document.getElementById('state-indicator');
  if (!indicator) return;

  const effectiveState = getEffectiveState();

  const stateDisplay = {
    [SDK_STATES.UNINITIALIZED]: { text: 'Not Started', class: 'state-idle' },
    [SDK_STATES.INITIALIZED]: { text: 'Initialized', class: 'state-ready' },
    [SDK_STATES.SCANNING]: { text: 'Scanning...', class: 'state-active' },
    [SDK_STATES.PAUSED]: { text: 'Paused', class: 'state-paused' },
    [SDK_STATES.STOPPED]: { text: 'Stopped', class: 'state-idle' },
    [SDK_STATES.DISPOSED]: { text: 'Disposed', class: 'state-idle' },
  };

  const display =
    stateDisplay[effectiveState] || stateDisplay[SDK_STATES.UNINITIALIZED];
  indicator.textContent = display.text;
  indicator.className = `state-indicator ${display.class}`;
}

/**
 * Enables/disables buttons based on current state.
 *
 */
function updateButtonStates() {
  const isInitialized = anylineInstance !== null;
  const effectiveState = getEffectiveState();
  const isScanning = effectiveState === SDK_STATES.SCANNING;
  const isPaused = effectiveState === SDK_STATES.PAUSED;
  const isStopped = effectiveState === SDK_STATES.STOPPED;

  // Control buttons
  // Note: SDK allows resumeScanning() from both PAUSED and STOPPED states
  setButtonEnabled('btn-stop', isScanning || isPaused);
  setButtonEnabled('btn-pause', isScanning);
  setButtonEnabled('btn-resume', isPaused || isStopped);
  setButtonEnabled('btn-remount', isInitialized);

  // Update Resume/Start button text based on state
  const resumeBtn = document.getElementById('btn-resume');
  if (resumeBtn) {
    resumeBtn.textContent = isStopped ? 'Start' : 'Resume';
    resumeBtn.setAttribute(
      'aria-label',
      isStopped ? 'Start scanning' : 'Resume scanning',
    );
  }

  // Camera control buttons - also check feature support
  setButtonEnabled('btn-refocus', isScanning && supportsRefocus);
  setButtonEnabled('btn-flash-on', isScanning && supportsFlash && !isFlashOn);
  setButtonEnabled('btn-flash-off', isScanning && supportsFlash && isFlashOn);
  setButtonEnabled('btn-mirror', isScanning || isPaused);
  setButtonEnabled('btn-reappend', isScanning || isPaused);
  setButtonEnabled('btn-flip-frames-lr', isScanning || isPaused);
  setButtonEnabled('btn-flip-frames-tb', isScanning || isPaused);
  setButtonEnabled('btn-flip-preview-tb', isScanning || isPaused);
  refreshFlipButtons();

  // Update flash button visibility based on current state
  updateFlashButtonVisibility();
}

/**
 * Helper to enable/disable a button by ID.
 */
function setButtonEnabled(id, enabled) {
  const btn = document.getElementById(id);
  if (btn) {
    btn.disabled = !enabled;
    btn.classList.toggle('btn-disabled', !enabled);
  }
}

/**
 * Updates flash button visibility to show only the relevant action.
 */
function updateFlashButtonVisibility() {
  const flashOnBtn = document.getElementById('btn-flash-on');
  const flashOffBtn = document.getElementById('btn-flash-off');
  if (flashOnBtn && flashOffBtn) {
    flashOnBtn.style.display = isFlashOn ? 'none' : 'flex';
    flashOffBtn.style.display = isFlashOn ? 'flex' : 'none';
  }
}

/**
 * Detects platform capabilities for flash and refocus features.
 *
 */
function detectFeatureSupport() {
  const ua = navigator.userAgent;
  const isAndroid = /Android/i.test(ua);
  const isChrome = /Chrome/i.test(ua) && !/Edge|Edg/i.test(ua);
  const isSafari = /Safari/i.test(ua) && !/Chrome/i.test(ua);
  const isIOS = /iPad|iPhone|iPod/.test(ua);

  // Refocus is only available on Chrome Android
  supportsRefocus = isAndroid && isChrome;

  // Flash is available on Chrome Android and Safari 18.4+
  // For Safari, we check for iOS 18.4+ support
  if (isAndroid && isChrome) {
    supportsFlash = true;
  } else if (isIOS && isSafari) {
    // Safari 18.4+ on iOS supports torch
    const safariMatch = ua.match(/Version\/(\d+)\.(\d+)/);
    if (safariMatch) {
      const major = Number.parseInt(safariMatch[1], 10);
      const minor = Number.parseInt(safariMatch[2], 10);
      supportsFlash = major > 18 || (major === 18 && minor >= 4);
    }
  }

  // Update UI to reflect feature availability
  updateFeatureSupportUI();
}

/**
 * Detects if the SDK would auto-mirror the camera stream.
 * The SDK mirrors by default on desktop (mirrorOnDesktop = true) or on mobile with user-facing camera.
 * Since we can't know the facingMode before camera starts, we detect desktop here.
 *
 * @returns {boolean} - True if SDK would auto-mirror
 */
/**
 * Updates UI elements to show feature availability.
 */
function updateFeatureSupportUI() {
  const refocusBtn = document.getElementById('btn-refocus');
  const flashOnBtn = document.getElementById('btn-flash-on');
  const flashOffBtn = document.getElementById('btn-flash-off');

  if (refocusBtn && !supportsRefocus) {
    refocusBtn.title = 'Refocus requires Chrome on Android';
  }

  if (flashOnBtn && !supportsFlash) {
    flashOnBtn.title = 'Flash requires Chrome on Android or Safari 18.4+';
  }
  if (flashOffBtn && !supportsFlash) {
    flashOffBtn.title = 'Flash requires Chrome on Android or Safari 18.4+';
  }
}

/**
 * PRELOAD PATTERN (Advanced Usage)
 *
 * For applications that need faster startup times, you can preload WASM modules
 * before starting the camera. This is useful for:
 * - Applications with loading screens
 * - Multi-step workflows where scanning is a later step
 * - Reducing perceived latency when the user initiates a scan
 *
 * Example implementation:
 *
 * ```javascript
 * // 1. Initialize with preload: true
 * const instance = window.anylinejs.init({
 *   preload: true,           // Enable preload mode
 *   preset: 'vin',
 *   license: yourLicense,
 *   element: rootElement,
 *   anylinePath: '/anylinejs',
 * });
 *
 * // 2. Call preload() - WASM downloads without starting camera
 * await instance.preload();
 * // At this point, WASM is loaded but camera hasn't started
 *
 * // 3. When ready to scan, start normally
 * await instance.startScanning();
 * // Camera starts immediately since WASM is already loaded
 * ```
 *
 * CACHING BEHAVIOR:
 * By default, the SDK caches WASM modules in the browser's IndexedDB.
 * This means subsequent loads are nearly instant. You can disable this with:
 *
 * ```javascript
 * const instance = window.anylinejs.init({
 *   enableCaching: false,    // Disable WASM caching (not recommended)
 *   // ... other options
 * });
 * ```
 *
 * For the preload example implementation, see: demo/preload-example.js
 */

/**
 * Initialize and mount the Anyline Web SDK.
 *
 * @param {HTMLSelectElement|{value: string}} selectElement - Element containing preset value
 */
async function mountAnylineWebSDK(selectElement) {
  // Validate selection
  if (!selectElement.value) {
    return;
  }

  showLoadingState('Initializing SDK...');

  try {
    // Don't carry the previous preset's result over
    pausedForResult = false;
    const modal = document.getElementById('result-modal');
    if (modal.open) modal.close();

    // Clean up existing instance before remounting
    // WHY: Proper cleanup prevents memory leaks and ensures clean state
    if (anylineInstance) {
      await cleanupInstance();
    }

    closeSidebar();
    currentPreset = selectElement.value;

    // Build configuration
    const config = buildSdkConfig(currentPreset);
    const parameters = {
      config,
      hapticFeedback: true,
      preset: currentPreset,
      license: globalThis.demoLicense,
      element: rootElement,
      debugAnyline: false,
      anylinePath: ANYLINE_PATH,
      enableFlipFramesLeftRight: flipFramesLeftRight,
      enableFlipFramesTopBottom: flipFramesTopBottom,
      viewConfig: {
        uiFeedback: getUiFeedbackConfig(currentPreset),
      },
    };

    // VIN-specific configuration for check digit validation
    if (currentPreset === 'vin_with_user_guidance') {
      parameters.config.vinConfig = { validateCheckDigit: true };
    }

    // Initialize SDK
    anylineInstance = globalThis.anylinejs.init(parameters);
    // init() writes the config merged with the preset back to parameters
    cancelOnResult = parameters.config.cancelOnResult !== false;
    updateState(SDK_STATES.INITIALIZED);

    // Set up result handler
    anylineInstance.onResult = (result) => {
      console.log('Scan Result:', result);
      displayResult(result.result);
    };

    // Set up camera selector
    await appendCameraSelector(anylineInstance);

    // Start scanning
    showLoadingState('Starting camera...');
    await anylineInstance.startScanning();
    updateState(SDK_STATES.SCANNING);

    isFlashOn = false;
    anylineInstance.camera.flipStream(flipPreviewTopBottom);
    refreshFlipButtons();

    hideLoadingState();
  } catch (error) {
    hideLoadingState();
    const { title, message } = handleError(error);
    displayError(message, title);
    updateState(SDK_STATES.UNINITIALIZED);
  }
}

/**
 * Builds SDK configuration based on preset.
 */
function buildSdkConfig(preset) {
  // cancelOnResult is not set here, so each preset's own value applies
  const baseConfig = {};

  // Barcode scanning benefits from disabling the consecutive result filter
  // to capture each scan even if the same code is scanned repeatedly
  if (preset === 'all_barcode_formats') {
    return {
      ...baseConfig,
      consecutiveEqualResultFilter: 0,
    };
  }

  return baseConfig;
}

/**
 * Clean up existing SDK instance.
 *
 */
async function cleanupInstance() {
  if (!anylineInstance) return;

  try {
    const effectiveState = getEffectiveState();
    if (
      effectiveState === SDK_STATES.SCANNING ||
      effectiveState === SDK_STATES.PAUSED
    ) {
      anylineInstance.stopScanning();
    }
    anylineInstance.dispose();
  } catch (error) {
    // Ignore cleanup errors - instance may already be disposed
    console.warn('[Anyline Demo] Cleanup warning:', error.message);
  }

  anylineInstance = null;
  updateState(SDK_STATES.DISPOSED);
}

/**
 * Stop scanning and reset SDK.
 */
function stopWebSDK() {
  closeSidebar();
  if (!anylineInstance) return;

  const effectiveState = getEffectiveState();
  if (
    effectiveState !== SDK_STATES.SCANNING &&
    effectiveState !== SDK_STATES.PAUSED
  ) {
    console.warn('[Anyline Demo] Cannot stop - not currently scanning');
    return;
  }

  try {
    anylineInstance.stopScanning();
    updateState(SDK_STATES.STOPPED);
  } catch (error) {
    const { title, message } = handleError(error);
    displayError(message, title);
  }
}

/**
 * Pause scanning (camera stays on).
 *
 */
function pauseWebSDK() {
  closeSidebar();
  if (!anylineInstance) return;

  const effectiveState = getEffectiveState();
  if (effectiveState !== SDK_STATES.SCANNING) {
    console.warn('[Anyline Demo] Cannot pause - not currently scanning');
    return;
  }

  try {
    anylineInstance.pauseScanning();
    updateState(SDK_STATES.PAUSED);
  } catch (error) {
    const { title, message } = handleError(error);
    displayError(message, title);
  }
}

/**
 * Resume paused or stopped scanning.
 * Note: SDK allows resumeScanning() from both PAUSED and STOPPED states.
 */
async function resumeWebSDK() {
  closeSidebar();
  if (!anylineInstance) return;

  const effectiveState = getEffectiveState();
  if (
    effectiveState !== SDK_STATES.PAUSED &&
    effectiveState !== SDK_STATES.STOPPED
  ) {
    console.warn(
      '[Anyline Demo] Cannot resume - not currently paused or stopped',
    );
    return;
  }

  try {
    await anylineInstance.resumeScanning();
    updateState(SDK_STATES.SCANNING);
  } catch (error) {
    const { title, message } = handleError(error);
    displayError(message, title);
  }
}

/**
 * Remount Web SDK (e.g., after configuration change).
 */
function remountWebSDK() {
  closeSidebar();
  if (currentPreset) {
    const fakeSelect = { value: currentPreset };
    mountAnylineWebSDK(fakeSelect);
  }
}

function toggleFlipFramesLeftRight() {
  if (!anylineInstance) return closeSidebar();
  flipFramesLeftRight = !flipFramesLeftRight;
  anylineInstance.camera.flipFramesLeftRight(flipFramesLeftRight);
  refreshFlipButtons();
  closeSidebar();
}

function toggleFlipFramesTopBottom() {
  if (!anylineInstance) return closeSidebar();
  flipFramesTopBottom = !flipFramesTopBottom;
  anylineInstance.camera.flipFramesTopBottom(flipFramesTopBottom);
  refreshFlipButtons();
  closeSidebar();
}

function toggleFlipPreviewTopBottom() {
  if (!anylineInstance) return closeSidebar();
  flipPreviewTopBottom = !flipPreviewTopBottom;
  anylineInstance.camera.flipStream(flipPreviewTopBottom);
  refreshFlipButtons();
  closeSidebar();
}

function refreshFlipButtons() {
  const set = (id, base, on) => {
    const b = document.getElementById(id);
    if (!b) return;
    b.textContent = `${base}: ${on ? 'On' : 'Off'}`;
    b.setAttribute('aria-pressed', String(on));
  };
  set(
    'btn-mirror',
    'Flip Preview Mirror',
    anylineInstance?.camera?.isMirrored() ?? false,
  );
  set('btn-flip-preview-tb', 'Flip Preview Upside Down', flipPreviewTopBottom);
  set('btn-flip-frames-lr', 'Flip OCR Frame L-R', flipFramesLeftRight);
  set('btn-flip-frames-tb', 'Flip OCR Frame T-B', flipFramesTopBottom);
}

/**
 * Refocus the camera.
 *
 * NOTE: This feature is only available on Chrome for Android.
 */
async function refocus() {
  closeSidebar();
  if (!anylineInstance) return;

  if (!supportsRefocus) {
    displayError(
      'Refocus is only available on Chrome for Android.',
      'Feature Not Supported',
    );
    return;
  }

  try {
    await anylineInstance.camera.refocus();
  } catch (error) {
    const { title, message } = handleError(error);
    displayError(message, title);
  }
}

/**
 * Turn on camera flash.
 *
 * NOTE: Flash is only available on Chrome Android and Safari 18.4+.
 */
async function enableFlash() {
  closeSidebar();
  if (!anylineInstance) return;

  if (!supportsFlash) {
    displayError(
      'Flash is only available on Chrome for Android or Safari 18.4+.',
      'Feature Not Supported',
    );
    return;
  }

  try {
    await anylineInstance.camera.activateFlash(true);
    isFlashOn = true;
    updateButtonStates();
  } catch (error) {
    // Revert state on failure
    isFlashOn = false;
    updateButtonStates();
    const { title, message } = handleError(error);
    displayError(message, title);
  }
}

/**
 * Turn off camera flash.
 */
async function disableFlash() {
  closeSidebar();
  if (!anylineInstance) return;

  try {
    await anylineInstance.camera.activateFlash(false);
    isFlashOn = false;
    updateButtonStates();
  } catch (error) {
    const { title, message } = handleError(error);
    displayError(message, title);
  }
}

/**
 * Toggle camera mirroring.
 *
 */
function mirrorCamera() {
  if (!anylineInstance) {
    closeSidebar();
    return;
  }

  try {
    anylineInstance.camera.mirrorStream(!anylineInstance.camera.isMirrored());
    refreshFlipButtons();
    closeSidebar();
  } catch (error) {
    refreshFlipButtons();
    closeSidebar();
    const { title, message } = handleError(error);
    displayError(message, title);
  }
}

/**
 * Reattach camera to the DOM.
 *
 */
function reappendCamera() {
  closeSidebar();
  if (!anylineInstance) return;

  try {
    anylineInstance.camera.reappend();
  } catch (error) {
    const { title, message } = handleError(error);
    displayError(message, title);
  }
}

/**
 * Add camera device selector to the sidebar.
 *
 * @param {object} anylineInstance
 */
async function appendCameraSelector(anylineInstance) {
  if (document.getElementById('camera-switcher')) return;

  try {
    // Request camera permission to get labeled device names
    // WHY: enumerateDevices only returns device labels after permission is granted
    const stream = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: false,
    });
    // Immediately stop the temporary stream - SDK manages its own stream
    stream.getTracks().forEach((track) => track.stop());

    const videoInputs = (
      await navigator.mediaDevices.enumerateDevices()
    ).filter((device) => device.kind === 'videoinput');

    // Only show selector if multiple cameras available
    if (videoInputs.length <= 1) return;

    renderSelect({
      options: [
        { text: 'Switch Camera', value: '' },
        ...videoInputs.map((device, index) => ({
          text: device.label || `Camera ${index + 1}`,
          value: device.deviceId,
        })),
      ],
      onSelect: async (deviceId) => {
        if (!deviceId) return;

        try {
          anylineInstance.camera.setCamera(deviceId);
          closeSidebar();
        } catch (error) {
          closeSidebar();
          const { title, message } = handleError(error);
          displayError(message, title);
        }
      },
    });
  } catch (error) {
    // Camera enumeration failed - likely permission denied
    console.warn('[Anyline Demo] Could not enumerate cameras:', error.message);
  }
}

/**
 * Create and render a select dropdown.
 *
 * @param {Object} params
 * @param {Array} params.options - List of {text, value}
 * @param {Function} params.onSelect - Callback on option select
 */
function renderSelect({ options, onSelect }) {
  const sidebar = document.getElementById('sidebar');
  const select = document.createElement('select');
  select.id = 'camera-switcher';
  select.className = 'preset-select';
  select.setAttribute('aria-label', 'Select camera');

  options.forEach((opt) => {
    const optionElement = document.createElement('option');
    optionElement.text = opt.text;
    optionElement.value = opt.value;
    select.appendChild(optionElement);
  });

  select.addEventListener('change', (e) => onSelect(e.target.value));
  sidebar.appendChild(select);
}

/**
 * Sidebar Controls
 */
function openSidebar() {
  const sidebar = document.getElementById('sidebar');
  sidebar.style.marginLeft = '0';
  sidebar.setAttribute('aria-hidden', 'false');
}

function closeSidebar() {
  const sidebar = document.getElementById('sidebar');
  sidebar.style.marginLeft = `-${sidebar.offsetWidth}px`;
  sidebar.setAttribute('aria-hidden', 'true');
}

/**
 * Show loading state with message.
 */
function showLoadingState(message) {
  const loadingEl = document.getElementById('loading-indicator');
  if (loadingEl) {
    loadingEl.textContent = message;
    loadingEl.classList.add('show');
  }
}

/**
 * Hide loading state.
 */
function hideLoadingState() {
  const loadingEl = document.getElementById('loading-indicator');
  if (loadingEl) {
    loadingEl.classList.remove('show');
  }
}

/**
 * Display scan result in a modal dialog.
 *
 * @param {object} result - The scan result object
 */
function displayResult(result) {
  const modal = document.getElementById('result-modal');
  const resultText = document.getElementById('result-modal-text');
  const heading = modal.querySelector('h2');

  // Keep an open error visible; continuous results would replace it at once.
  // With cancelOnResult the single result replaces it and pauses as usual.
  if (modal.open && modal.dataset.kind === 'error' && !cancelOnResult) return;

  heading.textContent = 'Scan Result';
  heading.style.color = '#333';
  resultText.textContent = JSON.stringify(result, null, 2);
  modal.dataset.kind = 'result';

  // Without cancelOnResult the scanner keeps running: show the latest
  // result without blocking the camera, and don't pause
  const continuous = !cancelOnResult;
  // The class tracks the open mode (:modal isn't supported before Safari 15.6)
  const wasContinuous = modal.classList.contains('result-modal--continuous');
  modal.classList.toggle('result-modal--continuous', continuous);
  // A dragged position only applies to the continuous box
  if (!continuous) resetResultBoxPosition(modal);

  // Reopen if the box is open in the other mode
  if (modal.open && wasContinuous !== continuous) modal.close();

  // Use native dialog API
  if (!modal.open) {
    if (continuous) modal.show();
    else modal.showModal();
  }

  // A longer result can push a dragged box out of the window
  if (continuous) {
    const box = modal.querySelector('.result-modal-content');
    const { x, y } = getBoxOffset(box);
    moveBoxInView(box, x, y);
  }

  // Pause scanning when showing result
  // WHY: Pausing (not stopping) allows quick resume after viewing result
  if (
    !continuous &&
    anylineInstance &&
    getEffectiveState() === SDK_STATES.SCANNING
  ) {
    anylineInstance.pauseScanning();
    pausedForResult = true;
    updateState(SDK_STATES.PAUSED);
  }
}

/**
 * Display error message in a modal dialog.
 *
 * @param {string} errorMessage - The error message to display
 * @param {string} [title='Error'] - The error title
 */
function displayError(errorMessage, title = 'Error') {
  const modal = document.getElementById('result-modal');
  const resultText = document.getElementById('result-modal-text');
  const heading = modal.querySelector('h2');

  heading.textContent = title;
  heading.style.color = '#d32f2f';
  resultText.textContent = errorMessage;
  modal.dataset.kind = 'error';

  // Errors always show as a modal, also over a continuous result box
  if (modal.open && modal.classList.contains('result-modal--continuous')) {
    modal.close();
  }
  modal.classList.remove('result-modal--continuous');
  resetResultBoxPosition(modal);

  // Use native dialog API
  if (!modal.open) {
    modal.showModal();
  }
}

/**
 * Close the result modal.
 */
async function closeResultModal() {
  const modal = document.getElementById('result-modal');

  // Use native dialog API
  if (modal.open) {
    modal.close();
  }

  await resumeAfterResult();
}

function resetResultBoxPosition(modal) {
  modal.querySelector('.result-modal-content').style.translate = '';
}

function getBoxOffset(box) {
  const [x = 0, y = 0] = (box.style.translate || '0px 0px')
    .split(' ')
    .map(parseFloat);
  return { x, y };
}

/**
 * Move the box by (x, y), then pull it back into the window if any edge is
 * outside. Measured after moving, because the box can change size (text
 * wrapping, longer results) while it is bottom-aligned.
 */
function moveBoxInView(box, x, y) {
  box.style.translate = `${x}px ${y}px`;
  const rect = box.getBoundingClientRect();
  const dx =
    Math.min(rect.left, 0) + Math.max(rect.right - globalThis.innerWidth, 0);
  const dy =
    Math.min(rect.top, 0) + Math.max(rect.bottom - globalThis.innerHeight, 0);
  if (dx || dy) box.style.translate = `${x - dx}px ${y - dy}px`;
}

/**
 * Let the user drag the continuous result box by its title, so it doesn't
 * cover the part of the camera view they need. Works with mouse and touch.
 */
function makeResultBoxDraggable(modal) {
  const box = modal.querySelector('.result-modal-content');
  const handle = modal.querySelector('h2');

  handle.addEventListener('pointerdown', (event) => {
    if (!modal.classList.contains('result-modal--continuous')) return;

    const { x, y } = getBoxOffset(box);
    const startX = event.clientX - x;
    const startY = event.clientY - y;
    handle.setPointerCapture(event.pointerId);

    const move = (e) => {
      moveBoxInView(box, e.clientX - startX, e.clientY - startY);
    };
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  });

  // Rotating the device or resizing the window can leave the box outside
  globalThis.addEventListener('resize', () => {
    if (!modal.open || !modal.classList.contains('result-modal--continuous')) {
      return;
    }
    const { x, y } = getBoxOffset(box);
    moveBoxInView(box, x, y);
  });
}

/**
 * Resume scanning if the demo paused it to show a result.
 * WHY: a pause set by the user in the sidebar must stay.
 */
async function resumeAfterResult() {
  if (!pausedForResult) return;
  pausedForResult = false;

  if (anylineInstance && getEffectiveState() === SDK_STATES.PAUSED) {
    try {
      await anylineInstance.resumeScanning();
      updateState(SDK_STATES.SCANNING);
    } catch (error) {
      console.warn('[Anyline Demo] Could not resume:', error.message);
    }
  }
}

/**
 * Handle page visibility changes.
 *
 */
function handleVisibilityChange() {
  if (document.visibilityState === 'visible' && anylineInstance) {
    // Small delay to let browser fully restore
    setTimeout(() => {
      const effectiveState = getEffectiveState();
      if (
        effectiveState === SDK_STATES.SCANNING ||
        effectiveState === SDK_STATES.PAUSED
      ) {
        try {
          anylineInstance.camera.reappend();
        } catch (error) {
          console.warn(
            '[Anyline Demo] Reappend on visibility change failed:',
            error.message,
          );
        }
      }
    }, 100);
  }
}

/**
 * Handle page show event (for back/forward cache restoration).
 *
 */
function handlePageShow(event) {
  if (event.persisted && anylineInstance) {
    // Page was restored from bfcache
    try {
      anylineInstance.camera.reappend();
    } catch (error) {
      console.warn(
        '[Anyline Demo] Reappend on pageshow failed:',
        error.message,
      );
    }
  }
}

/**
 * Handle page unload for cleanup.
 *
 */
function handleBeforeUnload() {
  if (anylineInstance) {
    try {
      anylineInstance.dispose();
    } catch {
      // Intentionally ignored - page is unloading, logging would be pointless
      // and the error cannot be meaningfully handled at this stage
    }
    anylineInstance = null;
  }
}

/**
 * Initialize demo when DOM is ready.
 */
document.addEventListener('DOMContentLoaded', () => {
  // Detect feature support
  detectFeatureSupport();

  // Initialize UI state
  updateState(SDK_STATES.UNINITIALIZED);

  // Set up page lifecycle handlers
  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('pageshow', handlePageShow);
  window.addEventListener('beforeunload', handleBeforeUnload);

  // Set up modal event handlers
  const modal = document.getElementById('result-modal');
  if (modal) {
    // ESC closes the box only when it's modal (showModal), not in continuous mode
    // Handle close event to resume scanning
    // Skip close events that arrive after the box was reopened
    modal.addEventListener('close', () => {
      if (!modal.open) resumeAfterResult();
    });

    // Close on backdrop click (click outside dialog content)
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        modal.close();
      }
    });

    makeResultBoxDraggable(modal);
  }

  // Start with sidebar open (visible by default on page load)
  const sidebar = document.getElementById('sidebar');
  if (sidebar) {
    sidebar.style.marginLeft = '0';
    sidebar.setAttribute('aria-hidden', 'false');
  }
});
