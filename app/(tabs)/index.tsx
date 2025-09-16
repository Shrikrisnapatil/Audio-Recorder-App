
import React, { useState, useEffect, useRef } from 'react';
import {
  View, StyleSheet, Text, TouchableOpacity, AppState, Dimensions, Animated, Modal, FlatList, Pressable, Alert
} from 'react-native';
import { Audio } from 'expo-av';
import { LinearGradient } from 'expo-linear-gradient';
import { Feather } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { deleteAsync } from 'expo-file-system/legacy';

const { width } = Dimensions.get('window');
const RECORDINGS_KEY = 'audio_recordings';

interface RecordingData {
  uri: string;
  name: string;
}

export default function AudioRecorderScreen() {
  const [recording, setRecording] = useState<Audio.Recording | null>(null);
  const [permissionResponse, requestPermission] = Audio.usePermissions();
  const [recordingStatus, setRecordingStatus] = useState<'idle' | 'recording' | 'paused' | 'stopped'>('idle');
  const [audioUri, setAudioUri] = useState<string | null>(null);
  const [sound, setSound] = useState<Audio.Sound | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [isStorageModalVisible, setStorageModalVisible] = useState(false);
  const [savedRecordings, setSavedRecordings] = useState<RecordingData[]>([]);
  const [playingUri, setPlayingUri] = useState<string | null>(null);

  const waveAnim = useRef(new Animated.Value(0)).current;
  const appState = useRef(AppState.currentState);
  const wasPausedByInterruption = useRef(false);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', async nextAppState => {
      if (appState.current.match(/active/) && nextAppState.match(/inactive|background/) && recordingStatus === 'recording') {
        wasPausedByInterruption.current = true;
        await pauseRecording(true);
      }
      if (appState.current.match(/inactive|background/) && nextAppState === 'active' && recordingStatus === 'paused' && wasPausedByInterruption.current) {
        wasPausedByInterruption.current = false;
        await resumeRecording();
      }
      appState.current = nextAppState;
    });
    return () => { subscription.remove(); };
  }, [recordingStatus]);

  useEffect(() => {
    const loadRecordings = async () => {
      try {
        const recordingsJson = await AsyncStorage.getItem(RECORDINGS_KEY);
        if (recordingsJson) setSavedRecordings(JSON.parse(recordingsJson));
      } catch (e) { console.error('Failed to load recordings.', e); }
    };
    loadRecordings();
  }, []);

  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (recordingStatus === 'recording') {
      interval = setInterval(() => setRecordingDuration(prev => prev + 1), 1000);
      Animated.loop(Animated.sequence([
        Animated.timing(waveAnim, { toValue: 1, duration: 500, useNativeDriver: true }),
        Animated.timing(waveAnim, { toValue: 0, duration: 500, useNativeDriver: true }),
      ])).start();
    } else {
      Animated.timing(waveAnim, { toValue: 0, duration: 500, useNativeDriver: true }).start();
    }
    return () => clearInterval(interval);
  }, [recordingStatus, waveAnim]);

  const formatTime = (seconds: number) => `${Math.floor(seconds / 60)}:${(seconds % 60).toString().padStart(2, '0')}`;

  const startRecording = async () => {
    try {
      if (permissionResponse?.status !== 'granted') await requestPermission();
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: true, playsInSilentModeIOS: true, interruptionModeIOS: 1,
        interruptionModeAndroid: 1, shouldDuckAndroid: true, staysActiveInBackground: true, playThroughEarpieceAndroid: false,
      });
      const { recording } = await Audio.Recording.createAsync(Audio.RecordingOptionsPresets.HIGH_QUALITY);
      setRecording(recording);
      setRecordingStatus('recording');
      setRecordingDuration(0);
    } catch (err) { console.error('Failed to start recording', err); }
  };

  const pauseRecording = async (isInterruption = false) => {
    if (!isInterruption) wasPausedByInterruption.current = false;
    if (!recording) return;
    try { await recording.pauseAsync(); setRecordingStatus('paused'); } catch (e) { console.error('Failed to pause recording', e); }
  };

  const resumeRecording = async () => {
    if (!recording) return;
    try { await recording.startAsync(); setRecordingStatus('recording'); } catch (e) { console.error('Failed to resume recording', e); }
  };

  const stopRecording = async () => {
    if (!recording) return;
    try {
      await recording.stopAndUnloadAsync();
      const uri = recording.getURI();
      setAudioUri(uri);
      setRecording(null);
      setRecordingStatus('stopped');
    } catch (err) { console.error('Failed to stop recording', err); }
  };

  const saveRecording = async () => {
    if (!audioUri) return;
    try {
      const newRecording = { uri: audioUri, name: `Recording ${new Date().toLocaleString()}` };
      const updatedRecordings = [...savedRecordings, newRecording];
      setSavedRecordings(updatedRecordings);
      await AsyncStorage.setItem(RECORDINGS_KEY, JSON.stringify(updatedRecordings));
      discardRecording();
    } catch (e) { console.error('Failed to save recording.', e); }
  };

  const discardRecording = () => {
    if (sound) sound.unloadAsync();
    setRecording(null); setRecordingStatus('idle'); setAudioUri(null);
    setSound(null); setIsPlaying(false); setRecordingDuration(0);
  };

  const handlePlayback = async (uri: string) => {
    if (sound && playingUri === uri) {
      if (isPlaying) { await sound.pauseAsync(); setIsPlaying(false); }
      else { await sound.playAsync(); setIsPlaying(true); }
    } else {
      if (sound) { await sound.unloadAsync(); }
      try {
        const { sound: newSound } = await Audio.Sound.createAsync({ uri });
        setSound(newSound);
        setIsPlaying(true); setPlayingUri(uri);
        newSound.setOnPlaybackStatusUpdate(status => {
          if (status.isLoaded && status.didJustFinish) {
            setIsPlaying(false); setPlayingUri(null); newSound.unloadAsync(); setSound(null);
          }
        });
        await newSound.playAsync();
      } catch (error) { console.error('Error playing sound:', error); }
    }
  };

  const deleteRecording = async (uri: string) => {
    try {
      if (sound && playingUri === uri) {
        await sound.unloadAsync();
        setSound(null); setPlayingUri(null); setIsPlaying(false);
      }
      await deleteAsync(uri);
      const updatedRecordings = savedRecordings.filter(rec => rec.uri !== uri);
      setSavedRecordings(updatedRecordings);
      await AsyncStorage.setItem(RECORDINGS_KEY, JSON.stringify(updatedRecordings));
    } catch (error) { console.error('Failed to delete recording', error); }
  };

  const confirmDelete = (uri: string) => {
    Alert.alert("Delete Recording", "Are you sure you want to permanently delete this recording?", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => deleteRecording(uri) },
    ]);
  };

  const renderRecordingItem = ({ item }: { item: RecordingData }) => (
    <View style={styles.recordingItem}>
      <Text style={styles.recordingName} numberOfLines={1} ellipsizeMode="tail">{item.name}</Text>
      <View style={styles.recordingActions}>
        <TouchableOpacity onPress={() => handlePlayback(item.uri)} style={styles.actionButton}>
          <Feather name={isPlaying && playingUri === item.uri ? 'pause-circle' : 'play-circle'} size={responsive(30)} color="#6E72FC" />
        </TouchableOpacity>
        <TouchableOpacity onPress={() => confirmDelete(item.uri)} style={styles.actionButton}>
          <Feather name="trash-2" size={responsive(28)} color="#ef4444" />
        </TouchableOpacity>
      </View>
    </View>
  );

  return (
    <View style={styles.container}>
      <View style={styles.card}>
        <TouchableOpacity style={styles.storageButton} onPress={() => setStorageModalVisible(true)}>
          <Feather name="list" size={responsive(24)} color="#333" /><Text style={styles.storageButtonText}>Audio Storage</Text>
        </TouchableOpacity>

        <Text style={styles.title}>Audio Recorder</Text>
        <View style={styles.waveformContainer}>
          {[0.2, 0.4, 0.3].map((val, i) => (
            <Animated.View key={i} style={[styles.wave, { transform: [{ scaleY: waveAnim.interpolate({ inputRange: [0, 1], outputRange: [val, val === 0.4 ? 1.5 : 1.2] }) }] }]} />
          ))}
        </View>
        <Text style={styles.timer}>{formatTime(recordingDuration)}</Text>
        <Text style={styles.statusText}>
          {recordingStatus === 'recording' && 'Recording...'}
          {recordingStatus === 'paused' && (wasPausedByInterruption.current ? 'Paused by interruption' : 'Paused')}
          {recordingStatus === 'stopped' && 'Preview & Save'}
          {recordingStatus === 'idle' && 'Press Record to Start'}
        </Text>

        <View style={styles.buttonContainer}>
          {recordingStatus === 'idle' && (
            <TouchableOpacity onPress={startRecording}><LinearGradient colors={['#AD1DEB', '#6E72FC']} style={styles.button}><Feather name="mic" size={responsive(28)} color="white" /></LinearGradient></TouchableOpacity>
          )}
          {recordingStatus === 'recording' && (
            <><TouchableOpacity onPress={() => pauseRecording(false)}><LinearGradient colors={['#fca5a5', '#ef4444']} style={styles.button}><Feather name="pause" size={responsive(28)} color="white" /></LinearGradient></TouchableOpacity>
            <TouchableOpacity onPress={stopRecording}><LinearGradient colors={['#fca5a5', '#ef4444']} style={styles.button}><Feather name="stop-circle" size={responsive(28)} color="white" /></LinearGradient></TouchableOpacity></>
          )}
          {recordingStatus === 'paused' && (
            <><TouchableOpacity onPress={resumeRecording}><LinearGradient colors={['#86efac', '#22c55e']} style={styles.button}><Feather name="play" size={responsive(28)} color="white" /></LinearGradient></TouchableOpacity>
            <TouchableOpacity onPress={stopRecording}><LinearGradient colors={['#fca5a5', '#ef4444']} style={styles.button}><Feather name="stop-circle" size={responsive(28)} color="white" /></LinearGradient></TouchableOpacity></>
          )}
          {recordingStatus === 'stopped' && audioUri && (
            <><TouchableOpacity onPress={saveRecording}><LinearGradient colors={['#60a5fa', '#2563eb']} style={styles.button}><Feather name="save" size={responsive(28)} color="white" /></LinearGradient></TouchableOpacity>
            <TouchableOpacity onPress={() => handlePlayback(audioUri)}><LinearGradient colors={['#86efac', '#22c55e']} style={styles.button}><Feather name={isPlaying && playingUri === audioUri ? 'pause' : 'play'} size={responsive(28)} color="white" /></LinearGradient></TouchableOpacity>
            <TouchableOpacity onPress={discardRecording}><LinearGradient colors={['#fca5a5', '#ef4444']} style={styles.button}><Feather name="trash-2" size={responsive(28)} color="white" /></LinearGradient></TouchableOpacity></>
          )}
        </View>
      </View>

      <Modal animationType="slide" transparent={true} visible={isStorageModalVisible} onRequestClose={() => setStorageModalVisible(false)}>
        <View style={styles.modalContainer}>
          <View style={styles.modalView}>
            <Text style={styles.modalTitle}>Saved Recordings</Text>
            <FlatList data={savedRecordings} renderItem={renderRecordingItem} keyExtractor={item => item.uri} ListEmptyComponent={<Text style={styles.emptyText}>No recordings saved yet.</Text>} />
            <Pressable style={styles.closeButton} onPress={() => setStorageModalVisible(false)}><Text style={styles.closeButtonText}>Close</Text></Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const responsive = (size: number) => width * (size / 375);

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f0f4f8' },
  card: { width: width * 0.9, maxWidth: 400, padding: responsive(20), borderRadius: responsive(20), backgroundColor: 'white', shadowColor: '#000', shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.1, shadowRadius: 20, elevation: 10, alignItems: 'center' },
  storageButton: { position: 'absolute', top: responsive(15), right: responsive(15), flexDirection: 'row', alignItems: 'center', padding: responsive(5) },
  storageButtonText: { marginLeft: responsive(5), fontSize: responsive(14), color: '#333' },
  title: { fontSize: responsive(26), fontWeight: 'bold', color: '#333', marginTop: responsive(30), marginBottom: responsive(20) },
  waveformContainer: { flexDirection: 'row', alignItems: 'center', height: responsive(50), marginBottom: responsive(15) },
  wave: { width: responsive(6), height: responsive(20), borderRadius: responsive(3), backgroundColor: '#6E72FC', marginHorizontal: responsive(3) },
  timer: { fontSize: responsive(42), fontWeight: '200', color: '#333', marginBottom: responsive(10) },
  statusText: { fontSize: responsive(16), color: '#666', marginBottom: responsive(30) },
  buttonContainer: { flexDirection: 'row', justifyContent: 'space-around', width: '100%' },
  button: { width: responsive(70), height: responsive(70), borderRadius: responsive(35), justifyContent: 'center', alignItems: 'center', shadowColor: '#000', shadowOffset: { width: 0, height: 5 }, shadowOpacity: 0.15, shadowRadius: 10, elevation: 5, marginHorizontal: 5 },
  modalContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.5)' },
  modalView: { width: '90%', maxHeight: '80%', backgroundColor: 'white', borderRadius: 20, padding: 20, alignItems: 'center', shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.25, shadowRadius: 4, elevation: 5 },
  modalTitle: { fontSize: responsive(22), fontWeight: 'bold', marginBottom: 20 },
  recordingItem: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 15, borderBottomWidth: 1, borderBottomColor: '#eee', width: '100%' },
  recordingName: { fontSize: responsive(16), flex: 1, marginRight: 10 },
  recordingActions: { flexDirection: 'row', alignItems: 'center' },
  actionButton: { paddingHorizontal: 8 },
  emptyText: { marginTop: 20, color: '#888' },
  closeButton: { marginTop: 20, backgroundColor: '#6E72FC', paddingVertical: 10, paddingHorizontal: 30, borderRadius: 20 },
  closeButtonText: { color: 'white', fontSize: responsive(16), fontWeight: 'bold' },
});
