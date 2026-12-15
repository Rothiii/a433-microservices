#!/bin/bash
# ============================================================
# build_push_image_karsajobs_ui.sh - Frontend (Karsa Jobs UI)
# ------------------------------------------------------------
# Tujuan: Build Docker image frontend lalu push ke GitHub
# Container Registry (GHCR) - saran kedua Dicoding 433.
# Urutan wajib: build -> login -> push.
# Eksekusi: ./build_push_image_karsajobs_ui.sh
# Variabel: GITHUB_TOKEN (PAT classic, scope write:packages)
# ============================================================

# Hentikan script jika ada perintah gagal (set -e)
set -e

# Username GitHub pemilik repo (dipakai juga sebagai username GHCR)
USERNAME_GITHUB="Rothiii"

# Nama image frontend di GHCR
IMAGE_NAME="ghcr.io/rothiii/karsajobs-ui:latest"

# 1) Build Docker image frontend dari Dockerfile di directory ini.
#    PERHATIAN: nilai VUE_APP_BACKEND (Node IP:Node Port backend)
#    sudah ditulis di berkas .env sebelum build, karena Vue sudah
#    menanam variabel itu ke dalam bundle saat build.
echo "[1/3] Build image frontend: $IMAGE_NAME"
docker build -t "$IMAGE_NAME" .

# 2) Login ke GitHub Container Registry (GHCR).
#    Token dibaca dari environment variable GITHUB_TOKEN supaya
#    password tidak pernah tertulis di script / repo.
echo "[2/3] Login ke GHCR sebagai $USERNAME_GITHUB"
echo "$GITHUB_TOKEN" | docker login ghcr.io -u "$USERNAME_GITHUB" --password-stdin

# 3) Push image frontend ke GHCR.
echo "[3/3] Push image frontend ke GHCR"
docker push "$IMAGE_NAME"

echo "Selesai. Image ter-push: $IMAGE_NAME"
