#!/usr/bin/env bash
# Builds fake-camera videos from MediaPipe's public sample images (needs curl + ffmpeg).
set -euo pipefail
D="$(cd "$(dirname "$0")" && pwd)/fixtures"; mkdir -p "$D"; cd "$D"
curl -sSfLO https://storage.googleapis.com/mediapipe-assets/thumb_up.jpg
curl -sSfLO https://storage.googleapis.com/mediapipe-assets/pose.jpg
ffmpeg -loglevel error -y -loop 1 -i thumb_up.jpg -t 2 -r 15 -vf "scale=-2:440,pad=640:480:(ow-iw)/2:(oh-ih)/2:color=white" -pix_fmt yuv420p hand.y4m
ffmpeg -loglevel error -y -loop 1 -i pose.jpg -t 2 -r 15 -vf "scale=640:-2,pad=640:480:0:(oh-ih)/2:color=white" -pix_fmt yuv420p pose.y4m
ffmpeg -loglevel error -y -i hand.y4m -frames:v 1 hand_frame.png
ffmpeg -loglevel error -y -i pose.y4m -frames:v 1 pose_frame.png
echo "fixtures ready in $D"
