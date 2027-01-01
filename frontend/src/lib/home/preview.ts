interface NetworkInfo extends EventTarget {
  saveData?: boolean;
}

export function watchPreferences(update: (allowed: boolean) => void) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const data = matchMedia('(prefers-reduced-data: reduce)');
  const connection = (navigator as Navigator & { connection?: NetworkInfo }).connection;
  function check() {
    update(!motion.matches && !data.matches && !connection?.saveData);
  }
  const sources = [motion, data, connection];
  check();
  sources.forEach(source => source?.addEventListener?.('change', check));
  return () => sources.forEach(source => source?.removeEventListener?.('change', check));
}

export function preview(source: string) {
  return (video: HTMLVideoElement) => {
    let visible = false;
    function sync() {
      if (!visible || document.hidden) {
        video.pause();
        return;
      }
      if (!video.src) video.src = source;
      video.muted = true;
      // Autoplay can be declined. Keep showing the cover in that case.
      video.play().catch(() => video.classList.remove('playing'));
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = !!entry && entry.intersectionRatio >= 0.05;
      sync();
    }, { threshold: 0.05 });
    observer.observe(video);
    document.addEventListener('visibilitychange', sync);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', sync);
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  };
}
