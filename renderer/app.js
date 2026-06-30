/* ═══════════════════════════════════════════════════════════════════════
   Dynamic Island for macOS — Renderer Logic v2
   Fixed: media controls, click-through, notifications, smooth updates
   ═══════════════════════════════════════════════════════════════════════ */

// ─── State ───────────────────────────────────────────────────────────
const STATES = { COMPACT: 'compact', EXPANDED: 'expanded', FULL: 'full' };
let currentState = STATES.COMPACT;
let collapseTimeout = null;
let isMouseOver = false;
let lastTrackName = '';
let timerInterval = null;
let timerRemaining = 0;
let timerTotal = 0;
let timerOverlayVisible = false;
let notifTimeout = null;
let isMediaControlInProgress = false;
let isPlayingState = false;

// ─── DOM Elements ────────────────────────────────────────────────────
const island = document.getElementById('island');
const notificationBanner = document.getElementById('notificationBanner');
const notifIcon = document.getElementById('notifIcon');
const notifTitle = document.getElementById('notifTitle');
const notifSubtitle = document.getElementById('notifSubtitle');

const compactTime = document.getElementById('compactTime');
const musicIndicator = document.getElementById('musicIndicator');
const batteryLevelMini = document.getElementById('batteryLevelMini');

const albumArt = document.getElementById('albumArt');
const albumArtPlaceholder = document.getElementById('albumArtPlaceholder');
const trackName = document.getElementById('trackName');
const artistName = document.getElementById('artistName');
const progressBar = document.getElementById('progressBar');

const fullAlbumArt = document.getElementById('fullAlbumArt');
const fullAlbumArtPlaceholder = document.getElementById('fullAlbumArtPlaceholder');
const fullTrackName = document.getElementById('fullTrackName');
const fullArtistName = document.getElementById('fullArtistName');
const fullProgressFill = document.getElementById('fullProgressFill');
const fullTimeElapsed = document.getElementById('fullTimeElapsed');
const fullTimeRemaining = document.getElementById('fullTimeRemaining');
const batteryFill = document.getElementById('batteryFill');
const batteryValue = document.getElementById('batteryValue');
const batteryLabel = document.getElementById('batteryLabel');
const dateValue = document.getElementById('dateValue');
const dateLabel = document.getElementById('dateLabel');
const timerValue = document.getElementById('timerValue');
const timerCard = document.getElementById('timerCard');
const timerRing = document.getElementById('timerRing');
const timerRingFill = document.getElementById('timerRingFill');
const timerOverlay = document.getElementById('timerOverlay');

// ─── State Machine ───────────────────────────────────────────────────

function setState(newState) {
  if (currentState === newState) return;
  if (timerOverlayVisible) hideTimerOverlay();

  currentState = newState;
  island.className = `island ${newState}`;
  if (isPlayingState) island.classList.add('playing');

  // Reset auto-collapse
  clearTimeout(collapseTimeout);
  if (newState !== STATES.COMPACT && !isMouseOver) {
    collapseTimeout = setTimeout(() => {
      if (!isMouseOver) setState(STATES.COMPACT);
    }, 6000);
  }
}

function cycleState() {
  switch (currentState) {
    case STATES.COMPACT: setState(STATES.EXPANDED); break;
    case STATES.EXPANDED: setState(STATES.FULL); break;
    case STATES.FULL: setState(STATES.COMPACT); break;
  }
}

// ─── Click Handling (FIXED: buttons get priority) ────────────────────

island.addEventListener('click', (e) => {
  // Don't cycle state if the user clicked a button or interactive element
  if (e.target.closest('[data-action], .info-card, .timer-preset-btn')) return;
  cycleState();
});

// ─── Media Control Buttons (FIXED: proper delegation with stopPropagation) ──

document.addEventListener('click', (e) => {
  const actionBtn = e.target.closest('[data-action]');
  if (!actionBtn) return;

  e.stopPropagation();
  e.preventDefault();

  const action = actionBtn.dataset.action;
  if (action && !isMediaControlInProgress) {
    handleMediaControl(action);
  }
});

// Timer card click
timerCard.addEventListener('click', (e) => {
  e.stopPropagation();
  handleTimerClick();
});

// Timer preset buttons
document.querySelectorAll('.timer-preset-btn').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const seconds = parseInt(btn.dataset.seconds);
    if (seconds) startTimer(seconds);
  });
});

// ─── Mouse Events (FIXED: document-level tracking for click-through) ──

document.addEventListener('mousemove', (e) => {
  const rect = island.getBoundingClientRect();
  const timerRect = timerOverlay.getBoundingClientRect();

  const overIsland = (
    e.clientX >= rect.left && e.clientX <= rect.right &&
    e.clientY >= rect.top && e.clientY <= rect.bottom
  );

  const overTimer = timerOverlayVisible && (
    e.clientX >= timerRect.left && e.clientX <= timerRect.right &&
    e.clientY >= timerRect.top && e.clientY <= timerRect.bottom
  );

  const shouldBeInteractive = overIsland || overTimer;

  if (shouldBeInteractive && !isMouseOver) {
    isMouseOver = true;
    window.dynamicIsland.setIgnoreMouse(false);
    clearTimeout(collapseTimeout);
  } else if (!shouldBeInteractive && isMouseOver) {
    isMouseOver = false;
    window.dynamicIsland.setIgnoreMouse(true);

    if (currentState !== STATES.COMPACT) {
      collapseTimeout = setTimeout(() => {
        if (!isMouseOver) setState(STATES.COMPACT);
      }, 3000);
    }
  }
});

// Fallback: ensure we detect mouse leave even if it exits the window
document.addEventListener('mouseleave', () => {
  if (isMouseOver) {
    isMouseOver = false;
    window.dynamicIsland.setIgnoreMouse(true);

    if (currentState !== STATES.COMPACT) {
      collapseTimeout = setTimeout(() => {
        if (!isMouseOver) setState(STATES.COMPACT);
      }, 2000);
    }
  }
});

// ─── Media Controls ──────────────────────────────────────────────────

async function handleMediaControl(action) {
  isMediaControlInProgress = true;

  // Immediate visual feedback
  if (action === 'playpause') {
    isPlayingState = !isPlayingState;
    updatePlayingClass();
  }

  try {
    const result = await window.dynamicIsland.mediaControl(action);
    if (result) {
      updateNowPlaying(result);

      // Show notification for track change
      if (action === 'next' || action === 'previous') {
        showNotification('🎵', result.track || 'Unknown', result.artist || '', 'success');
      }
    }
  } catch (err) {
    console.error('Media control error:', err);
  }

  isMediaControlInProgress = false;
}

function updatePlayingClass() {
  if (isPlayingState) {
    island.classList.add('playing');
  } else {
    island.classList.remove('playing');
  }
}

// ─── Notification System ─────────────────────────────────────────────

function showNotification(icon, title, subtitle, type = 'info', duration = 3000) {
  // Clear any existing notification
  clearTimeout(notifTimeout);

  notifIcon.textContent = icon;
  notifTitle.textContent = title;
  notifSubtitle.textContent = subtitle;
  notificationBanner.classList.add('visible');

  // Apply glow based on type
  island.classList.remove('music-glow', 'warning-glow', 'timer-glow', 'pulse');
  switch (type) {
    case 'success':
      island.classList.add('music-glow');
      break;
    case 'warning':
      island.classList.add('warning-glow');
      break;
    case 'timer':
      island.classList.add('timer-glow');
      break;
  }

  // Auto-expand to show notification
  if (currentState === STATES.COMPACT) {
    // Temporarily expand width for notification
    island.style.width = '300px';
    island.style.height = '44px';
  }

  notifTimeout = setTimeout(() => {
    notificationBanner.classList.remove('visible');
    island.classList.remove('music-glow', 'warning-glow', 'timer-glow', 'pulse');

    // Restore compact size
    if (currentState === STATES.COMPACT) {
      island.style.width = '';
      island.style.height = '';
    }
  }, duration);
}

// Listen for notifications from main process
window.dynamicIsland.onNotification((data) => {
  showNotification(data.icon, data.title, data.subtitle, data.type);
});

// ─── System Data Updates ─────────────────────────────────────────────

function updateSystemInfo(systemInfo) {
  if (!systemInfo) return;

  compactTime.textContent = systemInfo.time || '--:--';

  const battery = systemInfo.battery;
  if (battery && battery.percent !== null) {
    const pct = battery.percent;
    batteryValue.textContent = `${pct}%`;
    batteryLabel.textContent = battery.isCharging ? 'Charging' : 'Battery';

    batteryLevelMini.style.width = `${pct}%`;
    batteryFill.style.width = `${pct}%`;

    let color;
    if (pct <= 20) color = 'var(--red)';
    else if (pct <= 40) color = 'var(--orange)';
    else color = 'var(--green)';

    batteryLevelMini.style.background = color;
    batteryFill.style.background = color;
  }

  dateValue.textContent = systemInfo.date || '--';
  dateLabel.textContent = 'Today';
}

function updateNowPlaying(nowPlaying) {
  if (!nowPlaying) {
    musicIndicator.classList.remove('active', 'playing');
    trackName.textContent = 'Not Playing';
    artistName.textContent = '—';
    fullTrackName.textContent = 'Not Playing';
    fullArtistName.textContent = '—';
    albumArt.style.display = 'none';
    albumArtPlaceholder.style.display = 'flex';
    fullAlbumArt.style.display = 'none';
    fullAlbumArtPlaceholder.style.display = 'flex';
    isPlayingState = false;
    updatePlayingClass();
    return;
  }

  const isPlaying = nowPlaying.state === 'playing';
  isPlayingState = isPlaying;
  updatePlayingClass();

  // Music indicator
  musicIndicator.classList.add('active');
  musicIndicator.classList.toggle('playing', isPlaying);

  // Track info
  trackName.textContent = nowPlaying.track || 'Unknown';
  artistName.textContent = nowPlaying.artist || 'Unknown Artist';
  fullTrackName.textContent = nowPlaying.track || 'Unknown';
  fullArtistName.textContent = nowPlaying.artist || 'Unknown Artist';

  // Album art
  if (nowPlaying.artworkUrl) {
    albumArt.src = nowPlaying.artworkUrl;
    albumArt.style.display = 'block';
    albumArtPlaceholder.style.display = 'none';
    fullAlbumArt.src = nowPlaying.artworkUrl;
    fullAlbumArt.style.display = 'block';
    fullAlbumArtPlaceholder.style.display = 'none';
  } else {
    albumArt.style.display = 'none';
    albumArtPlaceholder.style.display = 'flex';
    fullAlbumArt.style.display = 'none';
    fullAlbumArtPlaceholder.style.display = 'flex';
  }

  // Progress
  if (nowPlaying.duration > 0) {
    const durationSec = nowPlaying.source === 'Spotify'
      ? nowPlaying.duration / 1000
      : nowPlaying.duration;
    const positionSec = nowPlaying.position;
    const progressPct = Math.min((positionSec / durationSec) * 100, 100);

    requestAnimationFrame(() => {
      progressBar.style.width = `${progressPct}%`;
      fullProgressFill.style.width = `${progressPct}%`;
    });

    fullTimeElapsed.textContent = formatTime(positionSec);
    fullTimeRemaining.textContent = `-${formatTime(Math.max(0, durationSec - positionSec))}`;
  }

  // Track change notification
  if (nowPlaying.track !== lastTrackName && lastTrackName !== '' && !isMediaControlInProgress) {
    showNotification('🎵', nowPlaying.track, nowPlaying.artist, 'success');

    if (currentState === STATES.COMPACT) {
      // Brief expand for track change
      setTimeout(() => {
        if (currentState === STATES.COMPACT && !isMouseOver) {
          setState(STATES.EXPANDED);
        }
      }, 200);
    }
  }
  lastTrackName = nowPlaying.track;
}

function formatTime(seconds) {
  if (!seconds || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

// ─── Timer ───────────────────────────────────────────────────────────

function handleTimerClick() {
  if (timerInterval) {
    // Running → stop
    clearInterval(timerInterval);
    timerInterval = null;
    timerRemaining = 0;
    timerTotal = 0;
    timerCard.classList.remove('active');
    timerValue.textContent = 'Set Timer';
    return;
  }

  // Show/hide presets
  if (timerOverlayVisible) {
    hideTimerOverlay();
  } else {
    showTimerOverlay();
  }
}

function showTimerOverlay() {
  timerOverlay.classList.add('visible');
  timerOverlayVisible = true;
}

function hideTimerOverlay() {
  timerOverlay.classList.remove('visible');
  timerOverlayVisible = false;
}

function startTimer(seconds) {
  hideTimerOverlay();
  timerTotal = seconds;
  timerRemaining = seconds;
  timerCard.classList.add('active');
  timerValue.textContent = formatTime(timerRemaining);

  showNotification('⏱️', 'Timer Started', formatTime(seconds), 'timer', 2000);

  timerInterval = setInterval(() => {
    timerRemaining--;

    if (timerRemaining <= 0) {
      clearInterval(timerInterval);
      timerInterval = null;
      timerCard.classList.remove('active');
      timerValue.textContent = 'Done!';

      // Big notification
      showNotification('⏰', 'Timer Done!', 'Your timer has finished', 'timer', 5000);
      island.classList.add('pulse');
      setTimeout(() => island.classList.remove('pulse'), 800);

      if (currentState === STATES.COMPACT) {
        setState(STATES.FULL);
      }

      setTimeout(() => {
        timerValue.textContent = 'Set Timer';
        timerTotal = 0;
      }, 5000);
      return;
    }

    timerValue.textContent = formatTime(timerRemaining);

    // Update ring
    const progress = ((timerTotal - timerRemaining) / timerTotal) * 100;
    requestAnimationFrame(() => {
      timerRingFill.style.strokeDashoffset = 100 - progress;
    });
  }, 1000);
}

// ─── Initialize ──────────────────────────────────────────────────────

async function init() {
  try {
    const systemInfo = await window.dynamicIsland.getSystemInfo();
    updateSystemInfo(systemInfo);
  } catch (e) {
    console.log('System info error:', e);
  }

  try {
    const nowPlaying = await window.dynamicIsland.getNowPlaying();
    updateNowPlaying(nowPlaying);
  } catch (e) {
    console.log('Now playing error:', e);
  }

  // Subscribe to periodic updates
  window.dynamicIsland.onSystemUpdate((data) => {
    requestAnimationFrame(() => {
      updateSystemInfo(data.systemInfo);
      updateNowPlaying(data.nowPlaying);
    });
  });

  // Welcome notification
  setTimeout(() => {
    showNotification('🏝️', 'Dynamic Island', 'Running on your Mac', 'success', 3000);
  }, 500);
}

init();
