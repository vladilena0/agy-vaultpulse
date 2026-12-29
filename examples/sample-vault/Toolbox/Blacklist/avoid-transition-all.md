---
title: Avoid transition: all in GPU animations
category: CSS Performance
status: active
priority: P0
---
# Avoid `transition: all`

Always declare explicit compositor properties (`transform`, `opacity`) instead of `transition: all` to avoid layout thrashing and unexpected paint stalls.
