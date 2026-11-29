"""
Falsora AI demo UI — exercises what has actually been built so far.
=====================================================================

This is NOT module 6.9 (Ujala's real frontend) and NOT a replacement for
Ujala's WebSocket session layer (6.13/6.14). It is a small internal tool so
Maheen can demo module 6.16 end to end with the real, trained models while
6.13/6.14 (the production live-session WebSocket server) doesn't exist yet.

Shows the real, already-working signal computations:

    1. Face detection + margin crop         (falsora_ai.common.faces)
    2. ELA + noise-residual forensic maps   (falsora_ai.engine_66.tampering)
    3. Live rolling-score / HIGH-RISK alert (module 6.16 — falsora_ai.engine_616),
       fed by one of two sources on the same page:
         - a real webcam, scored frame-by-frame by the quantized ONNX
           deepfake model (falsora_ai.service.predict_frame.FramePredictor) —
           the exact adapter module 6.14's WebSocket server will call;
         - a manual P(fake) override, kept for deterministically forcing a
           HIGH_RISK transition on demand (useful when presenting live and
           a real face isn't reliably triggering one).

Run with:  python demo_ui/app.py
Then open: http://127.0.0.1:5050
"""

from __future__ import annotations

import io
import time
import uuid
from pathlib import Path

import numpy as np
from flask import Flask, jsonify, redirect, render_template, request, url_for
from PIL import Image

from falsora_ai.common.faces import MTCNNDetector, crop_face
from falsora_ai.common.logging import get_logger
from falsora_ai.config import Config
from falsora_ai.contracts import FrameScore
from falsora_ai.engine_66.tampering.ela import compute_ela_map
from falsora_ai.engine_66.tampering.residual import compute_residual_map
from falsora_ai.engine_616.rolling import RollingScoreEngine
from falsora_ai.service.predict_frame import FramePredictor

logger = get_logger(__name__)

APP_ROOT = Path(__file__).resolve().parent
UPLOAD_DIR = APP_ROOT / "static" / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 25 * 1024 * 1024  # 25 MB

_cfg = Config()
_detector: MTCNNDetector | None = None  # built lazily — loading MTCNN costs a second or two
_frame_predictor: FramePredictor | None | bool = None  # None=not tried, False=unavailable


def _get_detector() -> MTCNNDetector:
    global _detector
    if _detector is None:
        _detector = MTCNNDetector(_cfg.face, device="cpu")
    return _detector


def _get_frame_predictor() -> FramePredictor | None:
    """Lazily load the quantized ONNX live model. Returns None (never raises)
    if the INT8 export is missing, so the webcam section degrades to a clear
    on-page message instead of crashing the whole demo."""
    global _frame_predictor
    if _frame_predictor is None:
        try:
            _frame_predictor = FramePredictor(cfg=_cfg, face_detector=_get_detector())
        except FileNotFoundError as exc:
            logger.warning("Live frame model unavailable: %s", exc)
            _frame_predictor = False
    return _frame_predictor or None


def _save_upload(file_storage) -> tuple[np.ndarray, str]:
    """Read an uploaded image into an RGB array and save a copy for display."""
    raw = file_storage.read()
    image = Image.open(io.BytesIO(raw)).convert("RGB")
    array = np.array(image)

    name = f"{uuid.uuid4().hex[:10]}.jpg"
    Image.fromarray(array).save(UPLOAD_DIR / name, quality=95)
    return array, name


def _save_array(array: np.ndarray, prefix: str) -> str:
    """Save an RGB or single-channel array as a JPEG under static/uploads, return its filename."""
    name = f"{prefix}_{uuid.uuid4().hex[:10]}.jpg"
    Image.fromarray(array).save(UPLOAD_DIR / name, quality=95)
    return name


@app.route("/")
def index():
    return render_template("index.html")


# --------------------------------------------------------------------------
# 1. Face detection + margin crop (M1)
# --------------------------------------------------------------------------


@app.route("/face", methods=["GET", "POST"])
def face():
    if request.method == "GET":
        return render_template("face.html", result=None)

    file = request.files.get("photo")
    if not file or file.filename == "":
        return render_template("face.html", result=None, error="Choose an image first.")

    array, original_name = _save_upload(file)

    start = time.perf_counter()
    box = _get_detector().detect_batch([array])[0]
    elapsed_ms = (time.perf_counter() - start) * 1000

    if box is None:
        return render_template(
            "face.html",
            result=None,
            error="No face detected above the configured confidence/size threshold.",
            original=original_name,
        )

    crop = crop_face(array, box, _cfg.face)
    crop_name = _save_array(crop, "crop")

    result = {
        "original": original_name,
        "crop": crop_name,
        "confidence": round(box.confidence, 4),
        "box": f"({box.x1}, {box.y1}) -> ({box.x2}, {box.y2})",
        "size_px": box.size,
        "margin": _cfg.face.margin,
        "crop_size": _cfg.face.crop_size,
        "elapsed_ms": round(elapsed_ms, 1),
    }
    return render_template("face.html", result=result, error=None)


# --------------------------------------------------------------------------
# 2. ELA + noise-residual forensic maps (M4)
# --------------------------------------------------------------------------


@app.route("/tampering", methods=["GET", "POST"])
def tampering():
    if request.method == "GET":
        return render_template("tampering.html", result=None)

    file = request.files.get("photo")
    if not file or file.filename == "":
        return render_template("tampering.html", result=None, error="Choose an image first.")

    array, original_name = _save_upload(file)

    ela_map = compute_ela_map(array, _cfg.tampering)
    residual_map = compute_residual_map(array)

    # Contrast-stretch each map independently for display only — the raw
    # uint8 maps are often visually flat (most pixels near 0), and the model
    # (once trained) will read the raw values, not this stretched version.
    def _stretch(m: np.ndarray) -> np.ndarray:
        m = m.astype(np.float32)
        lo, hi = float(m.min()), float(m.max())
        if hi <= lo:
            return np.zeros_like(m, dtype=np.uint8)
        return ((m - lo) / (hi - lo) * 255).astype(np.uint8)

    ela_name = _save_array(_stretch(ela_map), "ela")
    residual_name = _save_array(_stretch(residual_map), "residual")

    result = {
        "original": original_name,
        "ela": ela_name,
        "residual": residual_name,
        "ela_mean": round(float(ela_map.mean()), 3),
        "residual_mean": round(float(residual_map.mean()), 3),
        "ela_quality": _cfg.tampering.ela_quality,
        "ela_gain": _cfg.tampering.ela_gain,
    }
    return render_template("tampering.html", result=result, error=None)


# --------------------------------------------------------------------------
# 3. Live rolling-score / HIGH-RISK alert (M8)
# --------------------------------------------------------------------------

_SESSION_ID = "demo-session"
_engine = RollingScoreEngine(session_id=_SESSION_ID, config=_cfg.live)


@app.route("/rolling", methods=["GET"])
def rolling():
    return render_template(
        "rolling.html",
        config=_cfg.live,
        state=None,
        history=[],
        live_model_available=_get_frame_predictor() is not None,
    )


@app.route("/rolling/push", methods=["POST"])
def rolling_push():
    probability_fake = float(request.form.get("probability_fake", 0.5))
    quality_ok = request.form.get("quality_ok") == "on"

    frame = FrameScore(
        session_id=_SESSION_ID,
        frame_index=_engine.buffer.total_processed,
        probability_fake=probability_fake,
        quality_ok=quality_ok,
    )
    state = _engine.push(frame)
    return render_template(
        "rolling.html",
        config=_cfg.live,
        state=state,
        history=[s.score for s in _engine.buffer.buffered],
        live_model_available=_get_frame_predictor() is not None,
    )


@app.route("/rolling/push_live", methods=["POST"])
def rolling_push_live():
    """Real webcam path: one JPEG frame in, real ONNX-model FrameScore out,
    pushed into the same RollingScoreEngine instance as the manual form.
    This is exactly the call shape module 6.14's WebSocket server will make
    per incoming frame — see FramePredictor's module docstring."""
    predictor = _get_frame_predictor()
    if predictor is None:
        return jsonify({"error": "Live model unavailable on this machine."}), 503

    file = request.files.get("frame")
    if not file:
        return jsonify({"error": "No frame uploaded."}), 400
    frame_bytes = file.read()

    score = predictor.predict(
        frame_bytes,
        session_id=_SESSION_ID,
        frame_index=_engine.buffer.total_processed,
    )
    if isinstance(score, FrameScore):
        pass
    else:  # EngineError — undecodable frame, surface it and skip the push
        return jsonify({"error": score.message}), 200

    state = _engine.push(score, image_bytes=frame_bytes)
    history = [
        {
            "frame_index": s.score.frame_index,
            "probability_fake": round(s.score.probability_fake, 3),
            "authenticity": round(s.score.authenticity, 3),
            "face_detected": s.score.face_detected,
            "quality_ok": s.score.quality_ok,
        }
        for s in _engine.buffer.buffered
    ]
    return jsonify(
        {
            "risk_state": state.risk_state.value,
            "rolling_authenticity": round(state.rolling_authenticity, 4),
            "rolling_probability_fake": round(state.rolling_probability_fake, 4),
            "frames_in_buffer": state.frames_in_buffer,
            "buffer_capacity": state.buffer_capacity,
            "frames_processed_total": state.frames_processed_total,
            "alert_triggered": state.alert_triggered,
            "evidence_paths": state.evidence_paths,
            "face_detected": score.face_detected,
            "latency_ms": round(score.latency_ms, 1),
            "history": history,
        }
    )


@app.route("/rolling/reset", methods=["POST"])
def rolling_reset():
    _engine.reset()
    return redirect(url_for("rolling"))


if __name__ == "__main__":
    app.run(debug=True, port=5050)
