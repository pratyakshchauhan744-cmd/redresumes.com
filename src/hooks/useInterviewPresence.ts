import { useEffect, useState, type RefObject } from 'react';
import type { FaceDetector } from '@mediapipe/tasks-vision';

type FaceStatus = 'off' | 'checking' | 'present' | 'missing' | 'error';
const FACE_GRACE_MS = 2000;

export function useInterviewPresence(videoRef: RefObject<HTMLVideoElement>, stream: MediaStream | null) {
  const [faceStatus, setFaceStatus] = useState<FaceStatus>('off');
  const [facePause, setFacePause] = useState(true);
  const [pageActive, setPageActive] = useState(() => !document.hidden && document.hasFocus());
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const onBlur = () => setPageActive(false);
    const onFocus = () => {
      // Require a fresh camera result before restarting after a hidden tab.
      if (!document.hidden && document.hasFocus()) setFacePause(true);
      setPageActive(!document.hidden && document.hasFocus());
    };
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, []);

  useEffect(() => {
    if (!stream) {
      setFaceStatus('off');
      setFacePause(true);
      return;
    }
    let cancelled = false;
    let detector: FaceDetector | undefined;
    let interval: ReturnType<typeof setInterval> | undefined;
    let lastVideoTime = -1;
    let lastFrameAt = performance.now();
    let missingSince: number | null = null;
    setFaceStatus('checking');
    setFacePause(true);
    const check = () => {
      if (cancelled || document.hidden) return;
      const video = videoRef.current;
      const now = performance.now();
      const track = stream.getVideoTracks()[0];
      if (!track || track.readyState !== 'live' || track.muted || !track.enabled) {
        setFaceStatus('off');
        setFacePause(true);
        return;
      }
      try {
        if (!video || video.readyState < 2 || !video.videoWidth || video.currentTime === lastVideoTime) {
          if (now - lastFrameAt >= FACE_GRACE_MS) {
            setFaceStatus('missing');
            setFacePause(true);
          }
          return;
        }
        lastVideoTime = video.currentTime;
        lastFrameAt = now;
        const present = detector!.detectForVideo(video, now).detections.length > 0;
        if (present) {
          missingSince = null;
          setFaceStatus('present');
          setFacePause(false);
        } else {
          missingSince ??= now;
          setFaceStatus('missing');
          if (now - missingSince >= FACE_GRACE_MS) setFacePause(true);
        }
      } catch (error) {
        console.warn('Interview face check failed:', error);
        setFaceStatus('error');
        setFacePause(true);
        clearInterval(interval);
      }
    };
    void import('../lib/interviewFaceDetector').then(module => module.createInterviewFaceDetector()).then(created => {
      if (cancelled) { created.close(); return; }
      detector = created;
      lastFrameAt = performance.now();
      interval = setInterval(check, 250);
      check();
    }).catch(error => {
      if (cancelled) return;
      console.warn('Interview face detection could not start:', error);
      setFaceStatus('error');
      setFacePause(true);
    });
    return () => {
      cancelled = true;
      clearInterval(interval);
      detector?.close();
    };
  }, [stream, videoRef, retry]);

  return { faceStatus, facePause, pageActive, retryFaceCheck: () => setRetry(value => value + 1) };
}
