import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { TranscriptSession } from "../Transcript.tsx";
import { GLIDE_MS, followScroll, glideStart, glideTop, transcriptMark } from "./scroll.ts";

function boxOf(el: HTMLElement): string {
  return `${el.clientWidth}x${el.clientHeight}`;
}

export function useTranscriptScroll(session: TranscriptSession, followTick: number, onLoadOlder: ((id: string) => void) | undefined, waitingFor: string) {
  const scroller = useRef<HTMLDivElement | null>(null);
  const stick = useRef(true);
  const pinning = useRef(false);
  const lastTop = useRef(0);
  const lastBox = useRef("");
  const glide = useRef(0);
  const mark = transcriptMark(session.transcript, session.earlier);
  const lastMark = useRef(mark);
  const [away, setAway] = useState(false);
  const [fresh, setFresh] = useState(false);
  const earlier = session.earlier ?? 0;
  const shownEarlier = useRef(earlier);
  // The first row in view keeps its bottom edge as older items arrive above: older tool steps can join its block.
  const keep = useRef<{ row: Element | undefined; bottom: number; fromEnd: number } | null>(null);
  if (!stick.current && earlier < shownEarlier.current && scroller.current) {
    const el = scroller.current;
    const view = el.getBoundingClientRect().top;
    const row = [...(el.firstElementChild?.children ?? [])].find((child) => child.getBoundingClientRect().bottom > view);
    keep.current = { row, bottom: row?.getBoundingClientRect().bottom ?? 0, fromEnd: el.scrollHeight - el.scrollTop };
  }

  function notePlace(el: HTMLElement) {
    lastTop.current = el.scrollTop;
    lastBox.current = boxOf(el);
  }

  function pin(el: HTMLElement, top: number) {
    pinning.current = true;
    el.scrollTop = top;
    notePlace(el);
    pinning.current = false;
  }

  function scrollToEnd() {
    const el = scroller.current;
    if (!el || !stick.current || glide.current) return;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (gap < 2) {
      notePlace(el);
      return;
    }
    pin(el, el.scrollHeight);
  }

  function stopGlide() {
    if (glide.current) cancelAnimationFrame(glide.current);
    glide.current = 0;
  }

  // smooth glides the last window to the end. The reader scrolling up during it stops it.
  function follow(smooth = false) {
    stick.current = true;
    setAway(false);
    setFresh(false);
    stopGlide();
    const el = scroller.current;
    if (!el || !smooth || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      scrollToEnd();
      return;
    }
    const end = () => el.scrollHeight - el.clientHeight;
    const start = glideStart(el.scrollTop, end(), el.clientHeight);
    pin(el, start);
    const began = performance.now();
    const step = (now: number) => {
      glide.current = 0;
      if (!stick.current) return;
      const elapsed = now - began;
      pin(el, glideTop(start, end(), elapsed));
      if (elapsed < GLIDE_MS) glide.current = requestAnimationFrame(step);
    };
    glide.current = requestAnimationFrame(step);
  }

  useEffect(() => stopGlide, []);

  useLayoutEffect(() => {
    follow();
    const el = scroller.current;
    const content = el?.firstElementChild;
    if (!el || !content || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(() => {
      if (!stick.current) return;
      scrollToEnd();
    });
    observer.observe(content);
    observer.observe(el);
    return () => observer.disconnect();
  }, [session.id]);

  useLayoutEffect(() => {
    if (followTick) follow(true);
  }, [followTick]);

  useLayoutEffect(() => {
    if (!stick.current) return;
    scrollToEnd();
  }, [session.revision, session.pendingPermission, session.pendingQuestion]);

  const loadNearTop = useCallback(() => {
    const el = scroller.current;
    if (el && earlier && !session.loading && el.scrollTop < el.clientHeight) onLoadOlder?.(session.id);
  }, [earlier, session.id, session.loading, onLoadOlder]);

  useLayoutEffect(() => {
    const el = scroller.current;
    const kept = keep.current;
    if (el && kept && !stick.current) pin(el, kept.row?.isConnected ? el.scrollTop + kept.row.getBoundingClientRect().bottom - kept.bottom : el.scrollHeight - kept.fromEnd);
    keep.current = null;
    shownEarlier.current = earlier;
    if (stick.current) scrollToEnd();
    loadNearTop();
  }, [earlier, loadNearTop]);

  useEffect(() => {
    if (mark === lastMark.current) return;
    lastMark.current = mark;
    if (!stick.current) setFresh(true);
  }, [mark]);

  // A request the agent waits on is news too, even when the transcript did not change.
  useEffect(() => {
    if (waitingFor && !stick.current) setFresh(true);
  }, [waitingFor]);

  function onScroll() {
    const el = scroller.current;
    if (!el) return;
    const next = followScroll(
      { stick: stick.current, lastTop: lastTop.current },
      {
        pinning: pinning.current,
        resized: lastBox.current !== boxOf(el),
        scrollTop: el.scrollTop,
        gap: el.scrollHeight - el.scrollTop - el.clientHeight,
      },
    );
    stick.current = next.stick;
    notePlace(el);
    setAway(!next.stick);
    if (next.stick) setFresh(false);
    loadNearTop();
  }

  return { scroller, follow, away, fresh, onScroll };
}
