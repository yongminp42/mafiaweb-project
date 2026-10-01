(() => {
  const layout = document.querySelector('#roomLayout');
  const splitter = document.querySelector('#roomSplitter');
  if (!layout || !splitter) {
    return;
  }

  const roomId = document.body.dataset.roomId || 'unknown';
  const storageKey = `mafiagame:room-layout:${roomId}`;
  const minWidth = 38;
  const maxWidth = 68;
  const stackedLayout = window.matchMedia('(max-width: 991.98px)');
  let leftWidth = 48;

  try {
    const storedWidth = Number(window.localStorage.getItem(storageKey));
    if (Number.isFinite(storedWidth) && storedWidth >= minWidth && storedWidth <= maxWidth) {
      leftWidth = storedWidth;
    }
  } catch {
    // Resizing still works when browser storage is unavailable.
  }

  function applyWidth(width, save = false) {
    leftWidth = Math.max(minWidth, Math.min(maxWidth, Math.round(width)));
    layout.style.setProperty('--room-left-width', `${leftWidth}%`);
    splitter.setAttribute('aria-valuenow', String(leftWidth));
    if (save) {
      try {
        window.localStorage.setItem(storageKey, String(leftWidth));
      } catch {
        // The current page keeps the selected width even if it cannot be persisted.
      }
    }
  }

  function widthFromPointer(clientX) {
    const bounds = layout.getBoundingClientRect();
    if (bounds.width <= 0) {
      return leftWidth;
    }
    return ((clientX - bounds.left) / bounds.width) * 100;
  }

  splitter.addEventListener('pointerdown', event => {
    if (stackedLayout.matches || event.button !== 0) {
      return;
    }
    event.preventDefault();
    splitter.classList.add('is-dragging');
    splitter.setPointerCapture(event.pointerId);
    applyWidth(widthFromPointer(event.clientX));
  });

  splitter.addEventListener('pointermove', event => {
    if (splitter.hasPointerCapture(event.pointerId)) {
      applyWidth(widthFromPointer(event.clientX));
    }
  });

  function finishDragging(event) {
    if (splitter.hasPointerCapture(event.pointerId)) {
      splitter.releasePointerCapture(event.pointerId);
    }
    splitter.classList.remove('is-dragging');
    applyWidth(leftWidth, true);
  }

  splitter.addEventListener('pointerup', finishDragging);
  splitter.addEventListener('pointercancel', finishDragging);
  splitter.addEventListener('lostpointercapture', event => {
    splitter.classList.remove('is-dragging');
    applyWidth(leftWidth, true);
  });

  splitter.addEventListener('keydown', event => {
    if (stackedLayout.matches) {
      return;
    }
    let nextWidth = leftWidth;
    if (event.key === 'ArrowLeft') {
      nextWidth -= 2;
    } else if (event.key === 'ArrowRight') {
      nextWidth += 2;
    } else if (event.key === 'Home') {
      nextWidth = minWidth;
    } else if (event.key === 'End') {
      nextWidth = maxWidth;
    } else {
      return;
    }
    event.preventDefault();
    applyWidth(nextWidth, true);
  });

  applyWidth(leftWidth);
})();
