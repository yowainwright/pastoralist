FROM maven:3.9.11-eclipse-temurin-21@sha256:6fdc855a6ed81d288ca7ca37ac6ff5e9308b612485c0801d70b25a858c83d237 AS maven-report

WORKDIR /project
COPY tests/e2e/fixtures/maven-native/ ./
RUN mvn -B -ntp org.apache.maven.plugins:maven-help-plugin:3.5.1:effective-pom \
    -Doutput=/effective-pom.xml

FROM node:26-alpine@sha256:aadf416b2cdce311a8811ba3f0608a61b77dbf997500e2eafe781b51f6a0b019 AS maven

RUN apk add --no-cache bash jq xmlstarlet
WORKDIR /app
COPY dist/ ./pastoralist/
COPY package.json ./pastoralist/package.json
COPY tests/e2e/scripts/test-java.sh ./test.sh
COPY tests/e2e/fixtures/maven-native/ ./fixtures/
COPY --from=maven-report /effective-pom.xml ./
ENV NODE_ENV=test IS_DEBUGGING=false
ENTRYPOINT ["bash", "/app/test.sh"]
