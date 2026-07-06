import React, { useState, useEffect, useRef } from 'react';
import { 
  StyleSheet, 
  Text, 
  View, 
  Modal, 
  BackHandler, 
  Alert, 
  Dimensions, 
  SafeAreaView 
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { io } from 'socket.io-client';
import * as Camera from 'expo-camera';
import * as Location from 'expo-location';
import * as Battery from 'expo-battery';
import * as FileSystem from 'expo-file-system';

// قم بتغيير هذا العنوان إلى عنوان IP الخاص بحاسوبك المحرك للسيرفر المحلي
// مثلاً: 'http://192.168.1.15:3000'
const SERVER_URL = 'http://192.168.0.11:3000';
const ROOM_ID = 'default-room';

export default function App() {
  const [connected, setConnected] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [batteryLevel, setBatteryLevel] = useState(100);
  const [location, setLocation] = useState(null);
  const [hasCameraPermission, setHasCameraPermission] = useState(false);
  const [hasLocationPermission, setHasLocationPermission] = useState(false);

  const socketRef = useRef(null);
  const cameraRef = useRef(null);

  // 1. طلب الصلاحيات الأساسية عند التشغيل الأول
  useEffect(() => {
    (async () => {
      // إذن الكاميرا
      const cameraStatus = await Camera.requestCameraPermissionsAsync();
      setHasCameraPermission(cameraStatus.status === 'granted');

      // إذن الموقع الجغرافي
      const locationStatus = await Location.requestForegroundPermissionsAsync();
      setHasLocationPermission(locationStatus.status === 'granted');
      
      if (locationStatus.status === 'granted') {
        const loc = await Location.getCurrentPositionAsync({});
        setLocation(loc.coords);
      }

      // قراءة حالة البطارية الابتدائية
      const level = await Battery.getBatteryLevelAsync();
      setBatteryLevel(Math.round(level * 100));
    })();
  }, []);

  // 2. إدارة الاتصال والـ WebSockets
  useEffect(() => {
    socketRef.current = io(SERVER_URL);

    socketRef.current.on('connect', () => {
      setConnected(true);
      console.log('Connected to parental control server');
      // التسجيل كجهاز ابن
      socketRef.current.emit('register', { role: 'child', roomId: ROOM_ID });
      sendStats();
    });

    // استقبال أمر القفل من الأب
    socketRef.current.on('child_lock_state', ({ locked }) => {
      setIsLocked(locked);
    });

    // استقبال طلبات استعراض الملفات
    socketRef.current.on('get_files', async (path) => {
      try {
        // نستخدم المجلد المحلي للتطبيق كمسار افتراضي للاختبار
        const targetDir = path === '/' || path === '/storage/emulated/0' 
          ? FileSystem.documentDirectory 
          : path;

        const filesList = await FileSystem.readDirectoryAsync(targetDir);
        
        const filesData = await Promise.all(
          filesList.map(async (fileName) => {
            const fileUri = targetDir + fileName;
            const fileInfo = await FileSystem.getInfoAsync(fileUri);
            return {
              name: fileName,
              path: fileUri,
              isDir: fileInfo.isDirectory,
              size: fileInfo.size || 0,
              modified: fileInfo.modificationTime || Date.now()
            };
          })
        );

        socketRef.current.emit('files_data', { path: targetDir, files: filesData });
      } catch (err) {
        console.warn('Error reading directory:', err);
        // في حال الخطأ نرسل قائمة فارغة
        socketRef.current.emit('files_data', { path, files: [] });
      }
    });

    // استقبال أوامر التحكم بالكاميرا
    socketRef.current.on('camera_control', ({ start, cameraType }) => {
      if (start) {
        // في بيئة التطوير نقوم ببث لقطات سريعة أو تفعيل البث عبر WebRTC
        Alert.alert('تنبيه', 'تم طلب تشغيل الكاميرا من لوحة تحكم الأب.');
      }
    });

    socketRef.current.on('disconnect', () => {
      setConnected(false);
    });

    return () => {
      if (socketRef.current) {
        socketRef.current.disconnect();
      }
    };
  }, [batteryLevel, location, isLocked]);

  // 3. منع الابن من استخدام زر الرجوع عند قفل الشاشة
  useEffect(() => {
    const backAction = () => {
      if (isLocked) {
        // إذا كان الهاتف مقفلاً، نمنع الرجوع
        return true;
      }
      return false;
    };

    const backHandler = BackHandler.addEventListener(
      'hardwareBackPress',
      backAction
    );

    return () => backHandler.remove();
  }, [isLocked]);

  // 4. الاستماع لتغيرات البطارية وإرسالها للسيرفر تلقائياً
  useEffect(() => {
    const batterySubscription = Battery.addBatteryLevelListener(({ batteryLevel: newLevel }) => {
      const pct = Math.round(newLevel * 100);
      setBatteryLevel(pct);
      sendStats();
    });

    // تحديث الموقع الجغرافي دورياً (كل 5 دقائق مثلاً)
    let locationInterval = setInterval(async () => {
      if (hasLocationPermission) {
        const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        setLocation(loc.coords);
        sendStats();
      }
    }, 300000);

    return () => {
      batterySubscription.remove();
      clearInterval(locationInterval);
    };
  }, [hasLocationPermission]);

  // دالة إرسال الإحصائيات
  const sendStats = () => {
    if (socketRef.current && socketRef.current.connected) {
      socketRef.current.emit('child_update_stats', {
        battery: batteryLevel,
        isLocked: isLocked,
        location: location ? {
          lat: location.latitude,
          lng: location.longitude
        } : null
      });
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style="light" />
      
      {/* الواجهة العادية للتطبيق */}
      <View style={styles.innerContainer}>
        <Text style={styles.title}>تطبيق الرقابة الأبوية</Text>
        <Text style={styles.subtitle}>هذا الجهاز محمي وتحت إشراف العائلة</Text>

        <View style={styles.statusBox}>
          <Text style={styles.statusText}>
            حالة الاتصال: {connected ? '🟢 متصل بالسيرفر' : '🔴 غير متصل'}
          </Text>
          <Text style={styles.statusText}>شحن البطارية: {batteryLevel}%</Text>
          <Text style={styles.statusText}>
            الموقع: {location ? `${location.latitude.toFixed(4)}, ${location.longitude.toFixed(4)}` : 'جاري التحديد...'}
          </Text>
        </View>

        <Text style={styles.infoNote}>
          يعمل التطبيق في الخلفية بصمت. لا تقم بحذف هذا التطبيق لضمان سلامتك ومتابعة والديك لك.
        </Text>
      </View>

      {/* شاشة القفل الكاملة - تظهر فوق كل شيء ولا يمكن إغلاقها */}
      <Modal
        animationType="fade"
        transparent={false}
        visible={isLocked}
        onRequestClose={() => {
          // منع الإغلاق عند الضغط على زر الرجوع في الأندرويد
        }}
      >
        <View style={styles.lockOverlay}>
          <Text style={styles.lockIcon}>🔒</Text>
          <Text style={styles.lockTitle}>تم قفل الهاتف بواسطة الوالد</Text>
          <Text style={styles.lockSubtitle}>
            يرجى التحدث مع والدك لفتح قفل الجهاز.
          </Text>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0a0d1a',
  },
  innerContainer: {
    flex: 1,
    padding: 24,
    justifyContent: 'center',
    alignItems: 'center',
  },
  title: {
    fontSize: 22,
    fontWeight: 'bold',
    color: '#ffffff',
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 14,
    color: '#8e9bb0',
    marginBottom: 40,
    textAlign: 'center',
  },
  statusBox: {
    width: '100%',
    backgroundColor: '#16192e',
    padding: 20,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    marginBottom: 30,
    gap: 12,
  },
  statusText: {
    fontSize: 14,
    color: '#e2e8f0',
    textAlign: 'right',
  },
  infoNote: {
    fontSize: 12,
    color: '#64748b',
    textAlign: 'center',
    lineHeight: 18,
  },
  // تنسيق شاشة القفل
  lockOverlay: {
    flex: 1,
    backgroundColor: '#0f050b',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 30,
  },
  lockIcon: {
    fontSize: 80,
    marginBottom: 20,
  },
  lockTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#ef4444',
    marginBottom: 10,
    textAlign: 'center',
  },
  lockSubtitle: {
    fontSize: 14,
    color: '#9ca3af',
    textAlign: 'center',
    lineHeight: 20,
  },
});
