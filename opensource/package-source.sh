#!/bin/sh
set -eu
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
tar --exclude=public/source.tar.gz -czf "$tmp" LICENSE README.md SELF_HOST.md package-source.sh equipment-oss.service .env.example .eslintrc.json .gitignore .prettierignore Pipfile Pipfile.lock app components components.json context jobs lib middleware.ts next.config.mjs package.json package-lock.json pages pkgx.yaml postcss.config.js prettier.config.js prisma public styles tailwind.config.js trigger.ts tsconfig.json vercel.json
install -m 644 "$tmp" public/source.tar.gz
