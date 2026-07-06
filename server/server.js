const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');

const app = express();
app.use(cors());

// Serve Parent Dashboard static files
app.use(express.static(path.join(__dirname, '../dashboard')));

// Serve Child Simulator static files
app.use('/simulator', express.static(path.join(__dirname, '../simulator')));

// A simple status route
app.get('/status', (req, res) => {
  res.json({ status: 'running', timestamp: new Date() });
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

// Store active sessions: roomID -> { parent: socketId, child: socketId, status: {} }
const rooms = {};

io.on('connection', (socket) => {
  console.log(`User connected: ${socket.id}`);

  // Register client
  socket.on('register', ({ role, roomId }) => {
    if (!roomId) roomId = 'default-room';
    
    socket.join(roomId);
    socket.roomId = roomId;
    socket.role = role;

    if (!rooms[roomId]) {
      rooms[roomId] = { parent: null, child: null, status: { battery: 100, isLocked: false, isHidden: false, location: { lat: 30.0444, lng: 31.2357 } } };
    }

    if (role === 'parent') {
      rooms[roomId].parent = socket.id;
      console.log(`Parent registered in room: ${roomId}`);
      // Notify parent of child's presence if child is already connected
      if (rooms[roomId].child) {
        socket.emit('child_status_update', { connected: true, ...rooms[roomId].status });
      } else {
        socket.emit('child_status_update', { connected: false });
      }
    } else if (role === 'child') {
      rooms[roomId].child = socket.id;
      console.log(`Child registered in room: ${roomId}`);
      // Notify parent that child is online
      io.to(roomId).emit('child_status_update', { connected: true, ...rooms[roomId].status });
    }
  });

  // Forward lock/unlock commands from Parent to Child
  socket.on('command_lock', ({ locked }) => {
    const roomId = socket.roomId;
    if (roomId && rooms[roomId]) {
      rooms[roomId].status.isLocked = locked;
      // Broadcast to all in room, especially child
      io.to(roomId).emit('child_lock_state', { locked });
      // Notify parent of updated status
      io.to(roomId).emit('child_status_update', { connected: !!rooms[roomId].child, ...rooms[roomId].status });
      console.log(`Lock command sent to room ${roomId}: ${locked}`);
    }
  });

  // Forward app visibility hide/show command
  socket.on('command_visibility', ({ hidden }) => {
    const roomId = socket.roomId;
    if (roomId && rooms[roomId]) {
      rooms[roomId].status.isHidden = hidden;
      io.to(roomId).emit('child_visibility_state', { hidden });
      io.to(roomId).emit('child_status_update', { connected: !!rooms[roomId].child, ...rooms[roomId].status });
      console.log(`Visibility command sent to room ${roomId}: ${hidden}`);
    }
  });

  // Request file list from child
  socket.on('request_files', (path) => {
    const roomId = socket.roomId;
    if (roomId && rooms[roomId] && rooms[roomId].child) {
      io.to(rooms[roomId].child).emit('get_files', path);
      console.log(`Requesting files for path "${path}" in room ${roomId}`);
    }
  });

  // Receive file list from child and forward to parent
  socket.on('files_data', (data) => {
    const roomId = socket.roomId;
    if (roomId && rooms[roomId] && rooms[roomId].parent) {
      io.to(rooms[roomId].parent).emit('files_data_response', data);
    }
  });

  // Request live camera stream
  socket.on('request_camera', ({ start, cameraType }) => {
    const roomId = socket.roomId;
    if (roomId && rooms[roomId] && rooms[roomId].child) {
      io.to(rooms[roomId].child).emit('camera_control', { start, cameraType });
      console.log(`Camera control command in room ${roomId}: start=${start}, type=${cameraType}`);
    }
  });

  // Request live screen stream
  socket.on('request_screen', ({ start }) => {
    const roomId = socket.roomId;
    if (roomId && rooms[roomId] && rooms[roomId].child) {
      io.to(rooms[roomId].child).emit('screen_control', { start });
      console.log(`Screen control command in room ${roomId}: start=${start}`);
    }
  });

  // Forward Stream Frames (for fallback streaming when WebRTC is not established)
  socket.on('camera_frame', (frameData) => {
    const roomId = socket.roomId;
    if (roomId && rooms[roomId] && rooms[roomId].parent) {
      io.to(rooms[roomId].parent).emit('camera_frame_data', frameData);
    }
  });

  socket.on('screen_frame', (frameData) => {
    const roomId = socket.roomId;
    if (roomId && rooms[roomId] && rooms[roomId].parent) {
      io.to(rooms[roomId].parent).emit('screen_frame_data', frameData);
    }
  });

  // WebRTC Signaling Forwarding
  socket.on('webrtc_signal', (data) => {
    const roomId = socket.roomId;
    if (roomId && rooms[roomId]) {
      const recipientId = socket.role === 'parent' ? rooms[roomId].child : rooms[roomId].parent;
      if (recipientId) {
        io.to(recipientId).emit('webrtc_signal_received', {
          sender: socket.id,
          signal: data.signal,
          type: data.type // 'camera' or 'screen'
        });
      }
    }
  });

  // Child status updates (battery, location, lock state)
  socket.on('child_update_stats', (stats) => {
    const roomId = socket.roomId;
    if (roomId && rooms[roomId]) {
      rooms[roomId].status = { ...rooms[roomId].status, ...stats };
      io.to(roomId).emit('child_status_update', { connected: true, ...rooms[roomId].status });
    }
  });

  // Disconnection
  socket.on('disconnect', () => {
    console.log(`User disconnected: ${socket.id}`);
    const roomId = socket.roomId;
    if (roomId && rooms[roomId]) {
      if (socket.role === 'parent') {
        rooms[roomId].parent = null;
      } else if (socket.role === 'child') {
        rooms[roomId].child = null;
        // Notify parent that child is offline
        io.to(roomId).emit('child_status_update', { connected: false });
      }

      // Clean up empty rooms
      if (!rooms[roomId].parent && !rooms[roomId].child) {
        delete rooms[roomId];
      }
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Parental Control Backend running on port ${PORT}`);
});
