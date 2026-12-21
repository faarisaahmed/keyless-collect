// Camera + MediaPipe hand tracking.
import { FilesetResolver, HandLandmarker } from '../vendor/mediapipe/vision_bundle.mjs';

export class HandTracker {
  constructor(video) {
    this.video = video;
    this.landmarker = null;
    this.stream = null;
    this.delegate = null;
    this.lastTs = 0;
  }

  async init(onStatus = () => {}) {
    onStatus('Loading hand-tracking model…');
    const fileset = await FilesetResolver.forVisionTasks(new URL('../vendor/mediapipe/wasm', import.meta.url).href);
    const opts = (delegate) => ({
      baseOptions: { modelAssetPath: new URL('../models/hand_landmarker.task', import.meta.url).href, delegate },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    try {
      this.landmarker = await HandLandmarker.createFromOptions(fileset, opts('GPU'));
      this.delegate = 'GPU';
    } catch (e) {
      console.warn('GPU delegate failed, using CPU', e);
      this.landmarker = await HandLandmarker.createFromOptions(fileset, opts('CPU'));
      this.delegate = 'CPU';
    }
  }

  static async listCameras() {
    const devs = await navigator.mediaDevices.enumerateDevices();
    return devs.filter((d) => d.kind === 'videoinput');
  }

  /** An iPhone used as a webcam (Continuity Camera), but not its top-down Desk View. */
  static isPhone(cam) {
    return /iphone|continuity/i.test(cam.label || '') && !/desk view/i.test(cam.label || '');
  }

  /** Which camera to use: the one the person picked, else an iPhone, else the default. */
  static preferredCamera(cams, savedId) {
    if (savedId && cams.some((c) => c.deviceId === savedId)) return savedId;
    const phone = cams.find(HandTracker.isPhone);
    return phone ? phone.deviceId : null;
  }

  currentDeviceId() {
    const t = this.stream && this.stream.getVideoTracks()[0];
    return t ? t.getSettings().deviceId : null;
  }

  /**
   * Start the best camera. Browsers always open the built-in camera by default, and hide
   * camera names until permission is granted, so look again after the first start and
   * switch to an iPhone (Continuity Camera) if there is one.
   */
  async startBestCamera(savedId) {
    let id = HandTracker.preferredCamera(await HandTracker.listCameras(), savedId);
    let info = await this.startCamera(id || undefined);
    if (!id) {
      id = HandTracker.preferredCamera(await HandTracker.listCameras(), savedId);
      if (id && id !== info.deviceId) info = await this.startCamera(id);
    }
    return info;
  }

  /**
   * Continuity Camera often connects a few seconds after the page opens: switch to the
   * iPhone when it appears, unless the person picked a camera or allowSwitch() says no.
   */
  watchForPhone(allowSwitch, onSwitch) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.addEventListener) return;
    navigator.mediaDevices.addEventListener('devicechange', async () => {
      if (!this.stream || !allowSwitch()) return;
      const phone = (await HandTracker.listCameras()).find(HandTracker.isPhone);
      if (phone && phone.deviceId !== this.currentDeviceId()) {
        try {
          onSwitch(await this.startCamera(phone.deviceId));
        } catch (e) {
          console.warn('could not switch to iPhone camera', e);
        }
      }
    });
  }

  async startCamera(deviceId) {
    this.stopCamera();
    const video = {
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 60, min: 24 },
    };
    if (deviceId) video.deviceId = { exact: deviceId };
    else video.facingMode = 'user';
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
    } catch (e) {
      if (e.name === 'OverconstrainedError') {
        this.stream = await navigator.mediaDevices.getUserMedia({ video: deviceId ? { deviceId } : true, audio: false });
      } else throw e;
    }
    this.video.srcObject = this.stream;
    this.video.muted = true;
    this.video.playsInline = true;
    await this.video.play();
    const track = this.stream.getVideoTracks()[0];
    const s = track.getSettings();
    return { label: track.label, width: s.width, height: s.height, fps: s.frameRate, deviceId: s.deviceId };
  }

  stopCamera() {
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.stream = null;
  }

  /** Run detection on the current video frame. Returns frame for the engine, or null. */
  detect(tMs) {
    if (!this.landmarker || this.video.readyState < 2) return null;
    // MediaPipe needs strictly increasing timestamps.
    const ts = Math.max(this.lastTs + 1, Math.round(performance.now()));
    this.lastTs = ts;
    const res = this.landmarker.detectForVideo(this.video, ts);
    const hands = [];
    for (let i = 0; i < res.landmarks.length; i++) {
      const h = res.handedness[i] && res.handedness[i][0];
      hands.push({
        image: res.landmarks[i],
        world: res.worldLandmarks[i],
        label: h ? h.categoryName : 'Right',
        score: h ? h.score : 0.5,
      });
    }
    const aspect = this.video.videoWidth / this.video.videoHeight || 16 / 9;
    return { t: tMs, aspect, hands };
  }
}
