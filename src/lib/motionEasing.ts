import { Easing } from "remotion";

/**
 * GSAP-inspired easing curves mapped to native Remotion Easing functions.
 * Replaces robotic linear fades with crisp, decelerating studio motion.
 */
export const GSAP_EASE = {
  /** Snappy broadcast entrance — fast start, silky settle (GSAP expo.out) */
  expoOut: Easing.bezier(0.16, 1, 0.3, 1),
  /** Clean editorial slide/fade (GSAP power3.out) */
  power3Out: Easing.bezier(0.22, 1, 0.36, 1),
  /** Subtle playful overshoot for cards/badges (GSAP back.out(1.4)) */
  backOut: Easing.bezier(0.34, 1.4, 0.64, 1),
  /** Balanced camera pan/transition (GSAP power2.inOut) */
  power2InOut: Easing.bezier(0.45, 0, 0.55, 1),
  /** Quick crisp exit curve (GSAP power2.in) */
  power2In: Easing.bezier(0.55, 0.085, 0.68, 0.53),
} as const;
