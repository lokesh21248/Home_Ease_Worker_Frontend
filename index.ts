import './src/polyfills/expoGlobal';
// Register HOMEEASE_WORKER_BACKGROUND_LOCATION at bundle entry before expo-router mounts
// so Android headless background GPS wakeups always find TaskManager.defineTask registered.
import './src/services/TrackingLifecycleManager';
import 'expo-router/entry';
