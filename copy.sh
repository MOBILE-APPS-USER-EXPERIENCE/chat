#!/bin/bash
COPY_TARGET="/${PWD##*/}-bak"

rm -rf "..${COPY_TARGET}"
mkdir -p "..${COPY_TARGET}"

# Build rsync exclude arguments
EXCLUDE_ARGS=("--exclude=.git")

cp -r .gitignore .gitignore.tmp
printf '%s\n' '*.png' '*.jpg' '*.jpeg' '*.gif' '*.bmp' '*.tiff' '*.ico' '*.svg' \
'.gitignore.tmp' 'flatten.sh' >> .gitignore.tmp

[ -f .gitignore.tmp ] && EXCLUDE_ARGS+=("--filter=:- .gitignore.tmp")

rsync -a "${EXCLUDE_ARGS[@]}" ./ "../${COPY_TARGET}/"

rm -f .gitignore.tmp
