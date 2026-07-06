// Server URL - change if running on a different port/IP
const SERVER_URL = window.location.origin;
const ROOM_ID = 'default-room';

let socket;
let currentTab = 'overview';
let childConnected = false;
let screenStreaming = false;
let cameraStreaming = false;
let currentPath = '/storage/emulated/0';
let pathHistory = [];
let map, childMarker;

// Initialize Dashboard
document.addEventListener('DOMContentLoaded', () => {
    // Icon Initialization
    lucide.createIcons();

    // Tab Switching
    const navButtons = document.querySelectorAll('.nav-btn');
    navButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            const targetTab = btn.getAttribute('data-tab');
            switchTab(targetTab);
        });
    });

    // Reconnect Button
    document.getElementById('btn-reconnect').addEventListener('click', connectToServer);

    // Lock Switch
    document.getElementById('switch-lock').addEventListener('change', (e) => {
        const locked = e.target.checked;
        socket.emit('command_lock', { locked });
    });

    // App Visibility Switch
    document.getElementById('switch-visibility').addEventListener('change', (e) => {
        const hidden = e.target.checked;
        socket.emit('command_visibility', { hidden });
    });

    // Screen Stream Controls
    document.getElementById('btn-toggle-screen').addEventListener('click', toggleScreenStream);

    // Camera Stream Controls
    document.getElementById('btn-toggle-camera').addEventListener('click', toggleCameraStream);
    document.getElementById('btn-capture-snapshot').addEventListener('click', captureSnapshot);

    // File Explorer Navigation
    document.getElementById('btn-file-back').addEventListener('click', navigateFilesBack);
    document.getElementById('btn-refresh-files').addEventListener('click', () => requestFiles(currentPath));

    // Connect to Server
    connectToServer();
    
    // Initialize GPS Map
    initMap();
});

// Tab Switch Logic
function switchTab(tabId) {
    currentTab = tabId;
    
    // Update nav menu active states
    document.querySelectorAll('.nav-btn').forEach(btn => {
        if (btn.getAttribute('data-tab') === tabId) {
            btn.classList.add('active');
        } else {
            btn.classList.remove('active');
        }
    });

    // Update tab content displays
    document.querySelectorAll('.tab-content').forEach(content => {
        if (content.id === `tab-${tabId}`) {
            content.classList.add('active');
        } else {
            content.classList.remove('active');
        }
    });

    // Update Header Title
    const titleMap = {
        'overview': 'لوحة المراقبة العامة',
        'screen': 'بث الشاشة المباشر',
        'camera': 'فتح الكاميرا واللقطات',
        'files': 'متصفح الملفات والمجلدات',
        'controls': 'أدوات التحكم والقفل'
    };
    document.getElementById('page-title').textContent = titleMap[tabId] || 'لوحة التحكم';

    // Leaflet map refresh when visible
    if (tabId === 'overview' && map) {
        setTimeout(() => {
            map.invalidateSize();
        }, 100);
    }

    // Auto load files if files tab opened
    if (tabId === 'files' && childConnected) {
        requestFiles(currentPath);
    }
}

// Connect to Node.js Backend Server
function connectToServer() {
    console.log('Connecting to server...');
    
    if (socket) {
        socket.disconnect();
    }

    socket = io(SERVER_URL);

    socket.on('connect', () => {
        console.log('Connected to socket server');
        socket.emit('register', { role: 'parent', roomId: ROOM_ID });
        document.getElementById('room-id-display').textContent = ROOM_ID;
    });

    socket.on('connect_error', () => {
        console.warn('Failed to connect to backend server');
        updateChildConnectionStatus(false);
    });

    // Listen for child updates
    socket.on('child_status_update', (data) => {
        console.log('Received child status update:', data);
        if (data.connected) {
            updateChildConnectionStatus(true);
            updateChildUIStats(data);
        } else {
            updateChildConnectionStatus(false);
        }
    });

    // Handle screen share frames (fallback method)
    socket.on('screen_frame_data', (frame) => {
        if (screenStreaming) {
            const img = document.getElementById('screen-stream-img');
            img.src = frame;
            img.onload = () => {
                const container = img.parentElement;
                const ratio = img.naturalWidth / img.naturalHeight;
                if (ratio > 1.1) {
                    // Landscape (Desktop Screen)
                    container.style.aspectRatio = '16/9';
                    container.style.maxWidth = '100%';
                    container.style.height = 'auto';
                } else {
                    // Portrait (Phone Screen)
                    container.style.aspectRatio = '9/16';
                    container.style.maxWidth = '320px';
                    container.style.height = '560px';
                }
            };
        }
    });

    // Handle camera stream frames (fallback method)
    socket.on('camera_frame_data', (frame) => {
        if (cameraStreaming) {
            const img = document.getElementById('camera-stream-img');
            img.src = frame;
            document.getElementById('btn-capture-snapshot').disabled = false;
        }
    });

    // Handle file explorer lists
    socket.on('files_data_response', (data) => {
        renderFileList(data);
    });

    socket.on('disconnect', () => {
        console.log('Disconnected from socket server');
        updateChildConnectionStatus(false);
    });
}

// Update connection badges and states
function updateChildConnectionStatus(connected) {
    childConnected = connected;
    const dot = document.getElementById('status-dot');
    const text = document.getElementById('status-text');
    const overviewConn = document.getElementById('overview-connection');

    if (connected) {
        dot.className = 'status-dot online';
        text.textContent = 'هاتف الابن متصل حالياً';
        overviewConn.textContent = 'متصل بالإنترنت';
        overviewConn.style.color = 'var(--accent-green)';
    } else {
        dot.className = 'status-dot offline';
        text.textContent = 'غير متصل بهاتف الابن';
        overviewConn.textContent = 'غير متصل (أوفلاين)';
        overviewConn.style.color = 'var(--accent-red)';
        
        // Reset stats
        document.getElementById('stat-battery').textContent = '--%';
        document.getElementById('overview-battery-pct').textContent = '--%';
        
        // Stop stream UI states if disconnected
        if (screenStreaming) toggleScreenStream();
        if (cameraStreaming) toggleCameraStream();
    }
}

// Update UI elements based on child statistics
function updateChildUIStats(data) {
    // Battery
    if (data.battery !== undefined) {
        document.getElementById('stat-battery').textContent = `${data.battery}%`;
        document.getElementById('overview-battery-pct').textContent = `${data.battery}%`;
        
        const battIcon = document.getElementById('battery-icon');
        const overBattIcon = document.getElementById('overview-battery-icon');
        
        // Set battery icon representation
        let iconName = 'battery';
        if (data.battery > 80) iconName = 'battery';
        else if (data.battery > 50) iconName = 'battery-medium';
        else if (data.battery > 20) iconName = 'battery-low';
        else iconName = 'battery-warning';

        battIcon.setAttribute('data-lucide', iconName);
        overBattIcon.setAttribute('data-lucide', iconName);
        lucide.createIcons();
    }

    // Lock Status
    if (data.isLocked !== undefined) {
        const isLocked = data.isLocked;
        document.getElementById('switch-lock').checked = isLocked;
        document.getElementById('stat-lock').textContent = isLocked ? 'مغلق' : 'مفتوح';
        document.getElementById('overview-lock-status').textContent = isLocked ? 'مغلق حالياً' : 'مفتوح ويعمل';
        
        const lockIcon = document.getElementById('lock-icon');
        const overLockIcon = document.getElementById('overview-lock-icon');
        lockIcon.setAttribute('data-lucide', isLocked ? 'lock' : 'lock-keyhole-open');
        overLockIcon.setAttribute('data-lucide', isLocked ? 'shield-ban' : 'shield-check');
        
        document.getElementById('lock-indicator-block').style.display = isLocked ? 'flex' : 'none';
        document.getElementById('unlock-indicator-block').style.display = isLocked ? 'none' : 'flex';
        
        lucide.createIcons();
    }

    // App Hide/Stealth Mode Status
    if (data.isHidden !== undefined) {
        const isHidden = data.isHidden;
        document.getElementById('switch-visibility').checked = isHidden;
        document.getElementById('stat-visibility').textContent = isHidden ? 'مخفية' : 'مرئية';
        
        const visIcon = document.getElementById('visibility-icon');
        visIcon.setAttribute('data-lucide', isHidden ? 'ghost' : 'eye');
        
        document.getElementById('app-hidden-block').style.display = isHidden ? 'flex' : 'none';
        document.getElementById('app-visible-block').style.display = isHidden ? 'none' : 'flex';
        
        lucide.createIcons();
    }

    // Location Map Tracking
    if (data.location && data.location.lat && data.location.lng) {
        const lat = data.location.lat;
        const lng = data.location.lng;
        document.getElementById('location-coords').textContent = `خط العرض: ${lat.toFixed(5)}, خط الطول: ${lng.toFixed(5)}`;
        
        updateMapLocation(lat, lng);
    }
}

// Map Initialization (Leaflet)
function initMap() {
    // Cairo default
    map = L.map('map').setView([30.0444, 31.2357], 13);
    
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© OpenStreetMap contributors'
    }).addTo(map);

    // Custom pulse style icon for child marker
    const childIcon = L.divIcon({
        className: 'custom-child-marker',
        html: '<div style="background-color: #2563eb; width: 14px; height: 14px; border-radius: 50%; border: 2px solid white; box-shadow: 0 0 10px #2563eb;"></div>',
        iconSize: [14, 14]
    });

    childMarker = L.marker([30.0444, 31.2357], { icon: childIcon }).addTo(map)
        .bindPopup('موقع هاتف الابن')
        .openPopup();
}

function updateMapLocation(lat, lng) {
    if (map && childMarker) {
        const newLatLng = new L.LatLng(lat, lng);
        childMarker.setLatLng(newLatLng);
        map.panTo(newLatLng);
    }
}

// Toggle Screen Sharing Stream
function toggleScreenStream() {
    if (!childConnected) {
        alert('يرجى التأكد من اتصال هاتف الابن أولاً.');
        return;
    }

    screenStreaming = !screenStreaming;
    const btn = document.getElementById('btn-toggle-screen');
    const placeholder = document.getElementById('screen-placeholder');
    const img = document.getElementById('screen-stream-img');
    const pulse = document.getElementById('screen-pulse');

    if (screenStreaming) {
        btn.innerHTML = '<i data-lucide="square"></i> إيقاف بث الشاشة';
        btn.className = 'btn btn-danger';
        placeholder.style.display = 'none';
        img.style.display = 'block';
        pulse.style.display = 'inline-block';
        
        // Send request to child
        socket.emit('request_screen', { start: true });
    } else {
        btn.innerHTML = '<i data-lucide="play"></i> بدء بث شاشة الابن';
        btn.className = 'btn btn-primary';
        placeholder.style.display = 'flex';
        img.style.display = 'none';
        pulse.style.display = 'none';
        img.src = '';
        
        socket.emit('request_screen', { start: false });
    }
    lucide.createIcons();
}

// Toggle Camera Sharing Stream
function toggleCameraStream() {
    if (!childConnected) {
        alert('يرجى التأكد من اتصال هاتف الابن أولاً.');
        return;
    }

    cameraStreaming = !cameraStreaming;
    const btn = document.getElementById('btn-toggle-camera');
    const placeholder = document.getElementById('camera-placeholder');
    const img = document.getElementById('camera-stream-img');
    const pulse = document.getElementById('camera-pulse');
    const cameraType = document.getElementById('camera-select').value;
    const captureBtn = document.getElementById('btn-capture-snapshot');

    if (cameraStreaming) {
        btn.innerHTML = '<i data-lucide="square"></i> إيقاف الكاميرا';
        btn.className = 'btn btn-danger';
        placeholder.style.display = 'none';
        img.style.display = 'block';
        pulse.style.display = 'inline-block';
        captureBtn.disabled = false;
        
        // Send request to child
        socket.emit('request_camera', { start: true, cameraType });
    } else {
        btn.innerHTML = '<i data-lucide="video"></i> تشغيل الكاميرا';
        btn.className = 'btn btn-primary';
        placeholder.style.display = 'flex';
        img.style.display = 'none';
        pulse.style.display = 'none';
        img.src = '';
        captureBtn.disabled = true;
        
        socket.emit('request_camera', { start: false });
    }
    lucide.createIcons();
}

// Capture Snapshot from Camera view
function captureSnapshot() {
    const img = document.getElementById('camera-stream-img');
    if (!cameraStreaming || !img.src) return;

    const galleryGrid = document.getElementById('snapshot-gallery-grid');
    const emptyGallery = document.getElementById('empty-gallery');
    
    if (emptyGallery) {
        emptyGallery.style.display = 'none';
    }

    // Create item card
    const timeString = new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const item = document.createElement('div');
    item.className = 'gallery-item';
    item.innerHTML = `
        <img src="${img.src}" alt="Snapshot">
        <div class="gallery-item-time">${timeString}</div>
    `;

    // Click snapshot to view in full size
    item.addEventListener('click', () => {
        window.open(img.src, '_blank');
    });

    galleryGrid.insertBefore(item, galleryGrid.firstChild);
}

// Request files for a folder path
function requestFiles(path) {
    if (!childConnected) {
        const fileList = document.getElementById('files-list');
        fileList.innerHTML = `<tr><td colspan="5" class="table-loading">يرجى الاتصال بالهاتف أولاً لعرض الملفات.</td></tr>`;
        return;
    }
    document.getElementById('files-list').innerHTML = `<tr><td colspan="5" class="table-loading">جاري جلب قائمة الملفات...</td></tr>`;
    socket.emit('request_files', path);
}

// Render File Explorer list table
function renderFileList(data) {
    const fileListTable = document.getElementById('files-list');
    fileListTable.innerHTML = '';
    
    currentPath = data.path;
    document.getElementById('current-path').textContent = currentPath;

    // Manage back button state
    const backBtn = document.getElementById('btn-file-back');
    backBtn.disabled = pathHistory.length === 0;

    if (!data.files || data.files.length === 0) {
        fileListTable.innerHTML = `<tr><td colspan="5" class="table-loading">المجلد فارغ.</td></tr>`;
        return;
    }

    data.files.forEach(file => {
        const tr = document.createElement('tr');
        const fileIcon = file.isDir ? 'folder' : 'file';
        const fileClass = file.isDir ? 'dir-item' : 'file-item';
        
        // Human readable file size
        const sizeText = file.isDir ? '-' : formatBytes(file.size);
        const dateText = file.modified ? new Date(file.modified).toLocaleString('ar-EG') : 'غير متوفر';

        tr.innerHTML = `
            <td>
                <div class="file-name-cell ${fileClass}" data-path="${file.path}" data-is-dir="${file.isDir}">
                    <i data-lucide="${fileIcon}"></i>
                    <span>${file.name}</span>
                </div>
            </td>
            <td>${file.isDir ? 'مجلد' : 'ملف'}</td>
            <td>${sizeText}</td>
            <td>${dateText}</td>
            <td>
                ${file.isDir ? '' : `<button class="btn btn-secondary btn-sm btn-download-file" data-path="${file.path}" data-name="${file.name}"><i data-lucide="download"></i></button>`}
            </td>
        `;

        // Folder click navigates inside
        const nameCell = tr.querySelector('.file-name-cell');
        nameCell.addEventListener('click', () => {
            const isDir = nameCell.getAttribute('data-is-dir') === 'true';
            const itemPath = nameCell.getAttribute('data-path');
            if (isDir) {
                pathHistory.push(currentPath);
                requestFiles(itemPath);
            }
        });

        // Download Action handler
        const downloadBtn = tr.querySelector('.btn-download-file');
        if (downloadBtn) {
            downloadBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const filePath = downloadBtn.getAttribute('data-path');
                const fileName = downloadBtn.getAttribute('data-name');
                alert(`محاكاة تحميل الملف: ${fileName}\nالمسار: ${filePath}`);
            });
        }

        fileListTable.appendChild(tr);
    });

    lucide.createIcons();
}

// Navigate back in file history
function navigateFilesBack() {
    if (pathHistory.length > 0) {
        const prevPath = pathHistory.pop();
        requestFiles(prevPath);
    }
}

// Helper to convert size in bytes to human readable format
function formatBytes(bytes, decimals = 2) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}
