import { FaceDetector, FilesetResolver } from '@mediapipe/tasks-vision';

export async function createInterviewFaceDetector() {
  const simd = await FilesetResolver.isSimdSupported();
  // Vite emits these version-matched runtime assets alongside the application.
  const wasmLoaderPath = simd
    ? new URL('../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js', import.meta.url).href
    : new URL('../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.js', import.meta.url).href;
  const wasmBinaryPath = simd
    ? new URL('../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm', import.meta.url).href
    : new URL('../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.wasm', import.meta.url).href;
  return FaceDetector.createFromOptions({ wasmLoaderPath, wasmBinaryPath }, {
    baseOptions: { modelAssetPath: `${import.meta.env.BASE_URL}models/blaze_face_short_range.tflite`, delegate: 'CPU' },
    runningMode: 'VIDEO', minDetectionConfidence: 0.5,
  });
}
