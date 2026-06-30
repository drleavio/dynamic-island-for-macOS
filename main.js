const { app, BrowserWindow, ipcMain, Tray, Menu, screen, nativeImage } = require('electron');
const path = require('path');
const { exec, execFile, execSync } = require('child_process');

let mainWindow;
let tray;
let updateInterval;
let notificationWatcher;

// ─── Helper: Run AppleScript safely via stdin (no shell quoting issues) ──
function runAppleScript(script) {
  return new Promise((resolve) => {
    const proc = execFile('osascript', ['-'], { timeout: 5000 }, (err, stdout) => {
      if (err) {
        resolve('');
      } else {
        resolve((stdout || '').trim());
      }
    });
    proc.stdin.write(script);
    proc.stdin.end();
  });
}

function runAppleScriptSync(script) {
  try {
    const result = require('child_process').execFileSync('osascript', ['-'], {
      input: script,
      encoding: 'utf-8',
      timeout: 3000,
    });
    return (result || '').trim();
  } catch {
    return '';
  }
}

// ─── Window Setup ────────────────────────────────────────────────────
function createWindow() {
  const primaryDisplay = screen.getPrimaryDisplay();
  const { width: screenWidth } = primaryDisplay.workAreaSize;

  // Fixed max window size — NEVER resize this window.
  // The island CSS animates within this fixed frame.
  const WIN_WIDTH = 400;
  const WIN_HEIGHT = 460;
  const x = Math.round((screenWidth - WIN_WIDTH) / 2);
  const y = 0;

  mainWindow = new BrowserWindow({
    width: WIN_WIDTH,
    height: WIN_HEIGHT,
    x,
    y,
    frame: false,
    transparent: true,
    hasShadow: false,
    alwaysOnTop: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    closable: false,
    skipTaskbar: true,
    focusable: true,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false, // Keep animations smooth when unfocused
    },
  });

  // Stay above fullscreen apps
  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  // Click-through by default — renderer toggles this on hover
  mainWindow.setIgnoreMouseEvents(true, { forward: true });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.showInactive(); // Show without stealing focus
  });

  mainWindow.on('close', (e) => e.preventDefault());
  mainWindow.on('blur', () => {
    // Re-enable click-through when window loses focus
    mainWindow.setIgnoreMouseEvents(true, { forward: true });
  });
}

// ─── System Data ─────────────────────────────────────────────────────

function getBatteryInfo() {
  try {
    const raw = execSync('pmset -g batt', { encoding: 'utf-8', timeout: 2000 });
    const percentMatch = raw.match(/(\d+)%/);
    const chargingMatch = raw.match(/(AC Power|Battery Power)/);
    return {
      percent: percentMatch ? parseInt(percentMatch[1]) : null,
      isCharging: chargingMatch ? chargingMatch[1] === 'AC Power' : false,
    };
  } catch {
    return { percent: null, isCharging: false };
  }
}

async function getNowPlaying() {
  // Try Spotify first
  const spotifyScript = `
tell application "System Events"
  if (name of processes) contains "Spotify" then
    tell application "Spotify"
      if player state is playing then
        set trackName to name of current track
        set artistName to artist of current track
        set albumName to album of current track
        set artUrl to artwork url of current track
        set trackDuration to duration of current track
        set trackPosition to player position
        return "PLAYING|" & trackName & "|" & artistName & "|" & albumName & "|" & artUrl & "|" & trackDuration & "|" & trackPosition
      else if player state is paused then
        set trackName to name of current track
        set artistName to artist of current track
        set albumName to album of current track
        set artUrl to artwork url of current track
        set trackDuration to duration of current track
        set trackPosition to player position
        return "PAUSED|" & trackName & "|" & artistName & "|" & albumName & "|" & artUrl & "|" & trackDuration & "|" & trackPosition
      else
        return "STOPPED"
      end if
    end tell
  else
    return "NOT_RUNNING"
  end if
end tell`;

  let result = await runAppleScript(spotifyScript);

  if (result && result !== 'NOT_RUNNING' && result !== 'STOPPED') {
    const parts = result.split('|');
    return {
      state: parts[0].toLowerCase(),
      track: parts[1] || '',
      artist: parts[2] || '',
      album: parts[3] || '',
      artworkUrl: parts[4] || '',
      duration: parseFloat(parts[5]) || 0,
      position: parseFloat(parts[6]) || 0,
      source: 'Spotify',
    };
  }

  // Try Apple Music
  const musicScript = `
tell application "System Events"
  if (name of processes) contains "Music" then
    tell application "Music"
      if player state is playing then
        set trackName to name of current track
        set artistName to artist of current track
        set albumName to album of current track
        set trackDuration to duration of current track
        set trackPosition to player position
        return "PLAYING|" & trackName & "|" & artistName & "|" & albumName & "||" & trackDuration & "|" & trackPosition
      else if player state is paused then
        set trackName to name of current track
        set artistName to artist of current track
        set albumName to album of current track
        set trackDuration to duration of current track
        set trackPosition to player position
        return "PAUSED|" & trackName & "|" & artistName & "|" & albumName & "||" & trackDuration & "|" & trackPosition
      else
        return "STOPPED"
      end if
    end tell
  else
    return "NOT_RUNNING"
  end if
end tell`;

  result = await runAppleScript(musicScript);

  if (result && result !== 'NOT_RUNNING' && result !== 'STOPPED') {
    const parts = result.split('|');
    return {
      state: parts[0].toLowerCase(),
      track: parts[1] || '',
      artist: parts[2] || '',
      album: parts[3] || '',
      artworkUrl: '',
      duration: parseFloat(parts[5]) || 0,
      position: parseFloat(parts[6]) || 0,
      source: 'Apple Music',
    };
  }

  return null;
}

// ─── Media Controls (fixed: using execFile with stdin) ───────────────

async function mediaControl(action) {
  const scripts = {
    playpause: `
tell application "System Events"
  if (name of processes) contains "Spotify" then
    tell application "Spotify" to playpause
  else if (name of processes) contains "Music" then
    tell application "Music" to playpause
  end if
end tell`,
    next: `
tell application "System Events"
  if (name of processes) contains "Spotify" then
    tell application "Spotify" to next track
  else if (name of processes) contains "Music" then
    tell application "Music" to next track
  end if
end tell`,
    previous: `
tell application "System Events"
  if (name of processes) contains "Spotify" then
    tell application "Spotify" to previous track
  else if (name of processes) contains "Music" then
    tell application "Music" to back track
  end if
end tell`,
  };

  const script = scripts[action];
  if (script) {
    await runAppleScript(script);
    // Return fresh now-playing data after a short delay
    return new Promise((resolve) => {
      setTimeout(async () => {
        const np = await getNowPlaying();
        resolve(np);
      }, 300);
    });
  }
  return null;
}

// ─── Notification Monitoring ─────────────────────────────────────────

function getActiveNotifications() {
  // Query the macOS notification center for recent notifications
  // Uses sqlite3 to read from the notification database
  const script = `
set notifList to ""
tell application "System Events"
  set frontApp to name of first application process whose frontmost is true
end tell
return frontApp`;

  return runAppleScript(script);
}

function startNotificationWatcher() {
  // Monitor for system-level events we can surface:
  // 1. Volume changes
  // 2. Brightness changes
  // 3. Wi-Fi status
  // 4. Battery alerts

  let lastBatteryNotif = 100;

  notificationWatcher = setInterval(() => {
    if (!mainWindow || mainWindow.isDestroyed()) return;

    const battery = getBatteryInfo();
    if (battery.percent !== null) {
      // Battery low notifications
      if (battery.percent <= 10 && lastBatteryNotif > 10) {
        mainWindow.webContents.send('notification', {
          icon: '🪫',
          title: 'Battery Critical',
          subtitle: `${battery.percent}% remaining — plug in now`,
          type: 'warning',
        });
        lastBatteryNotif = battery.percent;
      } else if (battery.percent <= 20 && lastBatteryNotif > 20) {
        mainWindow.webContents.send('notification', {
          icon: '🔋',
          title: 'Battery Low',
          subtitle: `${battery.percent}% remaining`,
          type: 'warning',
        });
        lastBatteryNotif = battery.percent;
      }

      // Charging notification
      if (battery.isCharging && lastBatteryNotif < 20 && battery.percent >= 20) {
        mainWindow.webContents.send('notification', {
          icon: '⚡',
          title: 'Charging',
          subtitle: `${battery.percent}%`,
          type: 'success',
        });
      }

      lastBatteryNotif = battery.percent;
    }
  }, 15000);
}

// ─── IPC Handlers ────────────────────────────────────────────────────

function setupIPC() {
  ipcMain.handle('get-system-info', () => {
    const battery = getBatteryInfo();
    return {
      battery,
      time: new Date().toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      }),
      date: new Date().toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      }),
    };
  });

  ipcMain.handle('get-now-playing', async () => {
    return await getNowPlaying();
  });

  ipcMain.handle('media-control', async (_, action) => {
    return await mediaControl(action);
  });

  // Toggle mouse events for interactivity
  ipcMain.on('set-ignore-mouse', (_, ignore) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (ignore) {
        mainWindow.setIgnoreMouseEvents(true, { forward: true });
      } else {
        mainWindow.setIgnoreMouseEvents(false);
      }
    }
  });
}

// ─── Tray Icon ───────────────────────────────────────────────────────

function createTray() {
  const icon = nativeImage.createFromBuffer(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAeklEQVQ4T2NkoBAwUqifYdAb8P///38DEDAyMjIiuwQdMIIMA/GBBQ4cOPAfxEYxAAUMagPIMDSXoBuA1wsggzG8AHMFNl+gGIBiFpobkA0gKBfRvAVhAEFnEGUAIVeADCZoGsUKIMpBgQlxiRBVJhDjBarEg9QASmIDAOhCCcbHIKcAAAAASUVORK5CYII=',
      'base64'
    )
  );

  tray = new Tray(icon);
  tray.setToolTip('Dynamic Island');

  const contextMenu = Menu.buildFromTemplate([
    { label: '🏝️ Dynamic Island', enabled: false },
    { type: 'separator' },
    {
      label: 'Show/Hide',
      click: () => {
        if (mainWindow.isVisible()) mainWindow.hide();
        else mainWindow.show();
      },
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        clearInterval(updateInterval);
        clearInterval(notificationWatcher);
        mainWindow.removeAllListeners('close');
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(contextMenu);
}

// ─── App Lifecycle ───────────────────────────────────────────────────

app.whenReady().then(() => {
  app.dock.hide();

  setupIPC();
  createWindow();
  createTray();
  startNotificationWatcher();

  // Periodic updates — every 1.5s for responsive feel
  updateInterval = setInterval(async () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      const systemInfo = {
        battery: getBatteryInfo(),
        time: new Date().toLocaleTimeString('en-US', {
          hour: 'numeric',
          minute: '2-digit',
          hour12: true,
        }),
        date: new Date().toLocaleDateString('en-US', {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
        }),
      };
      const nowPlaying = await getNowPlaying();
      mainWindow.webContents.send('system-update', { systemInfo, nowPlaying });
    }
  }, 1500);
});

app.on('window-all-closed', () => {
  clearInterval(updateInterval);
  clearInterval(notificationWatcher);
  app.quit();
});
