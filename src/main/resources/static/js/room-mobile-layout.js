(() => {
  const tools = document.querySelector('.room-panel-tools');
  const titleRow = document.querySelector('.room-title-row');
  const chatHeader = document.querySelector('.chat-panel .card-header');
  const connectionStatus = document.querySelector('#chatConnectionStatus');
  if (!tools || !titleRow || !chatHeader || !connectionStatus) return;

  const mobile = window.matchMedia('(max-width: 991.98px)');
  const originalPosition = document.createComment('room tools');
  tools.before(originalPosition);

  function updateLayout() {
    const waitingOnMobile = mobile.matches && document.body.classList.contains('waiting-room');
    if (waitingOnMobile && tools.parentElement !== chatHeader) {
      chatHeader.insertBefore(tools, connectionStatus);
    } else if (!waitingOnMobile && tools.parentElement !== titleRow) {
      originalPosition.after(tools);
    }
  }

  mobile.addEventListener('change', updateLayout);
  new MutationObserver(updateLayout).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  updateLayout();
})();
