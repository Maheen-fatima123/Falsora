import cv2
import csv
from pathlib import Path
from tqdm import tqdm

# =====================================================
# CONFIGURATION
# =====================================================

RAW_DATASETS = Path("raw_datasets")
OUTPUT_DIR = Path("extracted_frames")

FRAME_INTERVAL = 50          # Save 1 frame every 30 frames
MAX_FRAMES_PER_VIDEO = 20    # Prevent huge datasets

IMAGE_EXTENSION = ".jpg"

VIDEO_EXTENSIONS = [
    ".mp4",
    ".avi",
    ".mov",
    ".mkv",
]

OUTPUT_DIR.mkdir(exist_ok=True)

METADATA_FILE = OUTPUT_DIR / "metadata.csv"

# =====================================================
# LABEL MAPPING
# =====================================================

REAL_FOLDERS = {
    "Celeb-real",
    "YouTube-real",
    "original",
    "real"
}

FAKE_FOLDERS = {
    "Celeb-synthesis",
    "Deepfakes",
    "Face2Face",
    "FaceSwap",
    "FaceShifter",
    "NeuralTextures",
    "DeepFakeDetection",
    "fake"
}

# =====================================================
# METADATA
# =====================================================

metadata_rows = []

# =====================================================
# FIND VIDEOS
# =====================================================


def collect_all_videos():

    videos = []

    for video in RAW_DATASETS.rglob("*"):

        if video.suffix.lower() not in VIDEO_EXTENSIONS:
            continue

        parent = video.parent.name

        if parent in REAL_FOLDERS:
            label = "real"

        elif parent in FAKE_FOLDERS:
            label = "fake"

        else:
            continue

        dataset = video.parents[1].name

        videos.append(
            {
                "path": video,
                "label": label,
                "dataset": dataset
            }
        )

    return videos


# =====================================================
# FRAME EXTRACTION
# =====================================================


def extract_video(video_info):

    video_path = video_info["path"]
    label = video_info["label"]
    dataset = video_info["dataset"]

    save_folder = (
        OUTPUT_DIR /
        dataset /
        label /
        video_path.stem
    )

    if save_folder.exists():

        existing = list(save_folder.glob("*.jpg"))

        if len(existing) >= MAX_FRAMES_PER_VIDEO:
            return

    save_folder.mkdir(parents=True, exist_ok=True)

    cap = cv2.VideoCapture(str(video_path))

    frame_index = 0
    saved = 0

    while True:

        ret, frame = cap.read()

        if not ret:
            break

        if frame_index % FRAME_INTERVAL == 0:

            filename = f"{saved:05d}{IMAGE_EXTENSION}"

            filepath = save_folder / filename

            cv2.imwrite(str(filepath), frame)

            metadata_rows.append([
                dataset,
                label,
                video_path.name,
                saved,
                str(filepath)
            ])

            saved += 1

            if saved >= MAX_FRAMES_PER_VIDEO:
                break

        frame_index += 1

    cap.release()


# =====================================================
# SAVE METADATA
# =====================================================


def save_metadata():

    with open(METADATA_FILE, "w", newline="") as f:

        writer = csv.writer(f)

        writer.writerow([
            "dataset",
            "label",
            "video",
            "frame_number",
            "image_path"
        ])

        writer.writerows(metadata_rows)


# =====================================================
# MAIN
# =====================================================

def main():

    print("=" * 60)
    print("Scanning datasets...")
    print("=" * 60)

    videos = collect_all_videos()

    print(f"\nFound {len(videos)} videos\n")

    for video in tqdm(videos):

        try:

            extract_video(video)

        except Exception as e:

            print(f"Skipped {video['path']}")
            print(e)

    save_metadata()

    print("\nDone.")
    print(f"Frames saved to: {OUTPUT_DIR}")
    print(f"Metadata saved to: {METADATA_FILE}")


if __name__ == "__main__":
    main()