FROM golang:1.26.1@sha256:cd78d88e00afadbedd272f977d375a6247455f3a4b1178f8ae8bbcb201743a8a AS go-toolchain

FROM node:26-alpine@sha256:aadf416b2cdce311a8811ba3f0608a61b77dbf997500e2eafe781b51f6a0b019

COPY --from=go-toolchain /usr/local/go /usr/local/go
ENV PATH="/usr/local/go/bin:${PATH}" NODE_ENV=test IS_DEBUGGING=false
WORKDIR /app
COPY dist/ ./pastoralist/
COPY package.json ./pastoralist/package.json
COPY tests/e2e/fixtures/go/ ./fixtures/
COPY tests/e2e/scripts/test-go.sh ./test.sh
ENTRYPOINT ["sh", "/app/test.sh", "/app/fixtures", "node", "/app/pastoralist/index.js"]
