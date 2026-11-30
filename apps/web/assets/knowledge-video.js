(function () {
  'use strict';
  var video = document.querySelector('.knowledge-demo video');
  var button = document.querySelector('[data-knowledge-play]');
  if (!video || !button || !('IntersectionObserver' in window)) return;

  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  var visible = false, pending = false, blocked = false, userPaused = false;
  var scriptPause = false, automatic = false, completed = false;

  function showButton() {
    button.hidden = !visible || !video.paused || pending || completed || (!blocked && !reduced.matches);
  }

  function pause() {
    if (!video.paused) {
      scriptPause = true;
      video.pause();
    }
  }

  function play(manual) {
    if (pending || !video.paused) return;
    if (manual) {
      blocked = false;
      userPaused = false;
      completed = false;
      video.muted = false;
      if (video.volume === 0) video.volume = 1;
    }
    pending = true;
    automatic = !manual;
    showButton();
    Promise.resolve(video.play()).then(function () {
      if (!visible || document.hidden) pause();
    }).catch(function (error) {
      if (error.name !== 'AbortError') blocked = true;
    }).finally(function () {
      pending = false;
      showButton();
    });
  }

  function sync() {
    if (!visible || document.hidden) pause();
    else if (reduced.matches || document.documentElement.dataset.motion === 'paused') {
      if (automatic) pause();
    } else if (!blocked && !userPaused && !completed) play(false);
    showButton();
  }

  video.addEventListener('play', function () {
    if (!pending) automatic = false;
    blocked = false;
    userPaused = false;
    completed = false;
    showButton();
  });
  video.addEventListener('pause', function () {
    if (scriptPause) scriptPause = false;
    else if (!video.ended) userPaused = true;
    showButton();
  });
  video.addEventListener('ended', function () {
    completed = true;
    showButton();
  });
  button.addEventListener('click', function () { play(true); });
  document.addEventListener('visibilitychange', sync);
  document.addEventListener('zyon:motion-change', sync);
  reduced.addEventListener('change', sync);

  new IntersectionObserver(function (entries) {
    visible = entries[0].isIntersecting && entries[0].intersectionRatio >= .35;
    sync();
  }, {threshold: [0, .35], rootMargin: '-80px 0px 0px 0px'}).observe(video);
}());
