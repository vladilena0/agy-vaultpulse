---
title: Percentage padding inside absolutely positioned overlays
domain: Frontend CSS
status: active
priority: P1
---
# Percentage `padding` on Absolutely Positioned Children

CSS percentage `padding` resolves against the **containing block's width**, not the element's own width. On a small `11.7%`-wide cubby inside a `1440px` stage, `padding: 5%` eats `144px` horizontally and collapses the inner sprite! Always use `px`/`rem` padding inside percentage-positioned overlay slots.
