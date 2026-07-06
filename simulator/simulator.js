const SERVER_URL = 'http://localhost:3000';
const ROOM_ID = 'default-room';

let socket;
let isLocked = false;
let isHidden = false;
let batteryLevel = 100;
let latitude = 30.044;
let longitude = 31.235;

// Media Streams and Intervals
let cameraStream = null;
let screenStream = null;
let cameraInterval = null;
let screenInterval = null;

// Mock File Explorer DB
const mockFiles = {
    "/storage/emulated/0": [
        { name: "المستندات (Documents)", path: "/storage/emulated/0/Documents", isDir: true, modified: Date.now() - 3600000 },
        { name: "الصور (Photos)", path: "/storage/emulated/0/Photos", isDir: true, modified: Date.now() - 7200000 },
        { name: "التحميلات (Downloads)", path: "/storage/emulated/0/Downloads", isDir: true, modified: Date.now() - 10800000 },
        { name: "سجل_الخطأ_للنظام.log", path: "/storage/emulated/0/system_error.log", isDir: false, size: 2450, modified: Date.now() - 150000 }
    ],
    "/storage/emulated/0/Documents": [
        { name: "تقرير_المدرسة.pdf", path: "/storage/emulated/0/Documents/school_project.pdf", isDir: false, size: 1045800, modified: Date.now() - 86400000 },
        { name: "واجب_الرياضيات.docx", path: "/storage/emulated/0/Documents/math_homework.docx", isDir: false, size: 45200, modified: Date.now() - 43200000 }
    ],
    "/storage/emulated/0/Photos": [
        { name: "رحلة_العائلة.jpg", path: "/storage/emulated/0/Photos/family_trip.jpg", isDir: false, size: 2045800, modified: Date.now() - 172800000 },
        { name: "صورتي_الشخصية.png", path: "/storage/emulated/0/Photos/profile_pic.png", isDir: false, size: 521000, modified: Date.now() - 9000000 }
    ],
    "/storage/emulated/0/Downloads": [
        { name: "لعبة_كلاش.apk", path: "/storage/emulated/0/Downloads/clash_game.apk", isDir: false, size: 68450000, modified: Date.now() - 3600000 },
        { name: "مقطع_صوتي_واتس.opus", path: "/storage/emulated/0/Downloads/whatsapp_voice.opus", isDir: false, size: 124000, modified: Date.now() - 7200000 }
    ]
};

// Initialize Simulator
document.addEventListener('DOMContentLoaded', () => {
    // Lucide Icons
    lucide.createIcons();

    // Clock
    setInterval(updateClock, 1000);
    updateClock();

    // Battery Controls
    const batterySlider = document.getElementById('slider-battery');
    batterySlider.addEventListener('input', (e) => {
        batteryLevel = parseInt(e.target.value);
        document.getElementById('lbl-battery').textContent = `${batteryLevel}%`;
        document.getElementById('phone-battery-status').textContent = `${batteryLevel}%`;
        
        const battIcon = document.getElementById('phone-battery-icon');
        let iconName = 'battery';
        if (batteryLevel > 80) iconName = 'battery';
        else if (batteryLevel > 50) iconName = 'battery-medium';
        else if (batteryLevel > 20) iconName = 'battery-low';
        else iconName = 'battery-warning';
        battIcon.setAttribute('data-lucide', iconName);
        lucide.createIcons();

        emitStats();
    });

    // Location Controls
    const latSlider = document.getElementById('slider-lat');
    const lngSlider = document.getElementById('slider-lng');
    const updateCoordsLabel = () => {
        latitude = parseFloat(latSlider.value);
        longitude = parseFloat(lngSlider.value);
        document.getElementById('lbl-coords').textContent = `خط العرض: ${latitude.toFixed(4)}, خط الطول: ${longitude.toFixed(4)}`;
        emitStats();
    };
    latSlider.addEventListener('input', updateCoordsLabel);
    lngSlider.addEventListener('input', updateCoordsLabel);

    // Socket Connection
    connectToServer();
});

// Update phone mockup clock
function updateClock() {
    const now = new Date();
    const hours = now.getHours().toString().padStart(2, '0');
    const minutes = now.getMinutes().toString().padStart(2, '0');
    document.getElementById('phone-clock').textContent = `${hours}:${minutes}`;
}

// Connect to socket backend
function connectToServer() {
    socket = io(SERVER_URL);

    socket.on('connect', () => {
        console.log('Connected to server as child');
        socket.emit('register', { role: 'child', roomId: ROOM_ID });
        
        // Send initial stats on connect
        emitStats();
    });

    // Handle system lock/unlock commands
    socket.on('child_lock_state', ({ locked }) => {
        isLocked = locked;
        const overlay = document.getElementById('lock-overlay');
        if (isLocked) {
            overlay.classList.add('active');
        } else {
            overlay.classList.remove('active');
        }
        console.log('Phone lock state updated:', isLocked);
    });

    // Handle app visibility toggle (stealth mode)
    socket.on('child_visibility_state', ({ hidden }) => {
        isHidden = hidden;
        const appIcon = document.getElementById('parental-control-app-icon');
        appIcon.style.display = isHidden ? 'none' : 'flex';
        console.log('App visibility state updated (hidden):', isHidden);
    });

    // Handle File requests from Parent
    socket.on('get_files', (path) => {
        console.log('Received request for files in path:', path);
        const files = mockFiles[path] || [];
        socket.emit('files_data', { path, files });
    });

    // Handle Camera streaming requests
    socket.on('camera_control', ({ start, cameraType }) => {
        if (start) {
            startCameraStream(cameraType);
        } else {
            stopCameraStream();
        }
    });

    // Handle Screen streaming requests
    socket.on('screen_control', ({ start }) => {
        if (start) {
            startScreenStream();
        } else {
            stopScreenStream();
        }
    });

    socket.on('disconnect', () => {
        console.log('Disconnected from server');
        stopCameraStream();
        stopScreenStream();
    });
}

// Emit stats (battery, GPS location, states) to parent
function emitStats() {
    if (socket && socket.connected) {
        socket.emit('child_update_stats', {
            battery: batteryLevel,
            isLocked: isLocked,
            isHidden: isHidden,
            location: {
                lat: latitude,
                lng: longitude
            }
        });
    }
}

// Start Camera Capture and Base64 Streaming
async function startCameraStream(type) {
    stopCameraStream(); // Ensure clean start
    document.getElementById('activity-camera-banner').style.display = 'flex';

    try {
        const constraints = {
            video: {
                facingMode: type === 'front' ? 'user' : 'environment',
                width: { ideal: 640 },
                height: { ideal: 480 }
            },
            audio: false
        };
        cameraStream = await navigator.mediaDevices.getUserMedia(constraints);
        
        const video = document.getElementById('hidden-video');
        video.srcObject = cameraStream;
        await video.play();

        const canvas = document.getElementById('hidden-canvas');
        const context = canvas.getContext('2d');

        // Start capturing frames at 8 FPS
        cameraInterval = setInterval(() => {
            if (video.paused || video.ended) return;
            
            // Adjust canvas sizing
            canvas.width = 480;
            canvas.height = 360;
            context.drawImage(video, 0, 0, canvas.width, canvas.height);
            
            // Convert to JPEG base64 string
            const jpegData = canvas.toDataURL('image/jpeg', 0.4);
            socket.emit('camera_frame', jpegData);
        }, 125);

        console.log('Camera streaming started successfully');
    } catch (err) {
        console.error('Error opening camera stream:', err);
        // Fallback: Stream a canvas animation instead of failing
        startMockStream('camera');
    }
}

// Stop Camera Capture
function stopCameraStream() {
    document.getElementById('activity-camera-banner').style.display = 'none';
    if (cameraInterval) {
        clearInterval(cameraInterval);
        cameraInterval = null;
    }
    if (cameraStream) {
        cameraStream.getTracks().forEach(track => track.stop());
        cameraStream = null;
    }
    const video = document.getElementById('hidden-video');
    video.srcObject = null;
}

// Start Screen Capture and Base64 Streaming
async function startScreenStream() {
    stopScreenStream(); // Clean start
    document.getElementById('activity-screen-banner').style.display = 'flex';

    try {
        // Request Screen share via HTML5 API with HD constraints
        screenStream = await navigator.mediaDevices.getDisplayMedia({
            video: { 
                width: { ideal: 1080 },
                height: { ideal: 1920 },
                frameRate: { ideal: 15 },
                cursor: "always" 
            },
            audio: false
        });

        const video = document.createElement('video');
        video.srcObject = screenStream;
        await video.play();

        const canvas = document.getElementById('hidden-canvas');
        const context = canvas.getContext('2d');

        // Capture frames at 6 FPS
        screenInterval = setInterval(() => {
            if (video.paused || video.ended) return;
            
            // Dynamically match the source's native size (supports HD portrait/landscape automatically)
            canvas.width = video.videoWidth || 1080;
            canvas.height = video.videoHeight || 1920;
            context.drawImage(video, 0, 0, canvas.width, canvas.height);
            
            const jpegData = canvas.toDataURL('image/jpeg', 0.90); // HD Quality compression (0.90 is crisp and sharp)
            socket.emit('screen_frame', jpegData);
        }, 166);

        // Listen for when user stops sharing screen from the browser bar
        screenStream.getVideoTracks()[0].onended = () => {
            stopScreenStream();
        };

        console.log('Screen streaming started successfully');
    } catch (err) {
        console.warn('Error starting screen stream or permission denied:', err);
        // Fallback: draw animated mock display representing the phone screen
        startMockStream('screen');
    }
}

// Stop Screen Capture
function stopScreenStream() {
    document.getElementById('activity-screen-banner').style.display = 'none';
    if (screenInterval) {
        clearInterval(screenInterval);
        screenInterval = null;
    }
    if (screenStream) {
        screenStream.getTracks().forEach(track => track.stop());
        screenStream = null;
    }
}

// Fallback: Mock stream drawer (useful when camera/screen shares are blocked or unsupported)
function startMockStream(type) {
    console.log(`Starting mock animation for ${type} fallback`);
    const canvas = document.getElementById('hidden-canvas');
    const context = canvas.getContext('2d');
    
    if (type === 'screen') {
        canvas.width = 720;
        canvas.height = 1280; // Portrait HD Phone aspect ratio (9:16)
    } else {
        canvas.width = 640;
        canvas.height = 480;
    }

    let frameCount = 0;
    const drawInterval = setInterval(() => {
        if (type === 'screen') {
            // Draw Phone Launcher Background
            context.fillStyle = '#0f172a';
            context.fillRect(0, 0, canvas.width, canvas.height);
            
            // Draw gradient header
            const grad = context.createLinearGradient(0, 0, 0, 180);
            grad.addColorStop(0, '#1e1b4b');
            grad.addColorStop(1, 'transparent');
            context.fillStyle = grad;
            context.fillRect(0, 0, canvas.width, 180);

            // Draw status bar
            context.fillStyle = '#94a3b8';
            context.font = 'bold 22px Cairo, sans-serif';
            context.textAlign = 'right';
            context.fillText(`🔋 100% | 📶 4G`, canvas.width - 40, 50);
            context.textAlign = 'left';
            context.fillText(`${new Date().toLocaleTimeString('ar-EG', {hour: '2-digit', minute:'2-digit'})}`, 40, 50);

            // Draw active pulse indicator
            context.fillStyle = 'rgba(59, 130, 246, 0.15)';
            context.beginPath();
            context.arc(canvas.width / 2, 450, 120 + Math.sin(frameCount * 0.15) * 15, 0, 2 * Math.PI);
            context.fill();

            context.fillStyle = '#3b82f6';
            context.beginPath();
            context.arc(canvas.width / 2, 450, 80, 0, 2 * Math.PI);
            context.fill();

            // Draw app grid mocks (rounded rectangles)
            context.fillStyle = 'rgba(255,255,255,0.06)';
            for (let row = 0; row < 3; row++) {
                for (let col = 0; col < 4; col++) {
                    const x = 70 + col * 150;
                    const y = 680 + row * 180;
                    
                    // Rounded rect
                    context.beginPath();
                    context.roundRect(x, y, 90, 90, 18);
                    context.fill();
                }
            }

            // Draw overlay text
            context.fillStyle = '#ffffff';
            context.font = 'bold 36px Cairo, sans-serif';
            context.textAlign = 'center';
            context.fillText('شاشة هاتف الابن المباشرة (HD)', canvas.width / 2, 440);
            
            context.fillStyle = '#94a3b8';
            context.font = '22px monospace';
            context.fillText(`FRAME: ${frameCount} | SPEED: 60fps`, canvas.width / 2, 490);
        } else {
            // Camera mock drawing (landscape)
            context.fillStyle = '#111827';
            context.fillRect(0, 0, canvas.width, canvas.height);

            // Draw grid/circles representing camera animation
            context.strokeStyle = '#10b981';
            context.lineWidth = 3;
            context.beginPath();
            context.arc(canvas.width / 2, canvas.height / 2, 60 + Math.sin(frameCount * 0.1) * 15, 0, 2 * Math.PI);
            context.stroke();

            // Draw text status
            context.fillStyle = '#ffffff';
            context.font = '18px Cairo, sans-serif';
            context.textAlign = 'center';
            context.fillText('كاميرا هاتف الابن (HD)', canvas.width / 2, canvas.height / 2 + 5);
            context.font = '12px monospace';
            context.fillText(`Frame: ${frameCount} | Time: ${new Date().toLocaleTimeString()}`, canvas.width / 2, canvas.height / 2 + 35);
        }
        
        const jpegData = canvas.toDataURL('image/jpeg', 0.90);
        socket.emit(`${type}_frame`, jpegData);
        frameCount++;
    }, 166);

    if (type === 'camera') cameraInterval = drawInterval;
    else screenInterval = drawInterval;
}
