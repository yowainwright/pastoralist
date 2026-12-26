plugins {
    java
}

configurations.all {
    resolutionStrategy {
        force("com.google.guava:guava:33.3.1-jre")
        dependencySubstitution {
            substitute(module("commons-logging:commons-logging")).using(module("org.slf4j:jcl-over-slf4j:2.0.16"))
        }
    }
}
