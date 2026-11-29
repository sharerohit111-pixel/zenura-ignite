(() => {
  const button = document.getElementById('stocks-share-button');
  const status = document.getElementById('stocks-share-status');
  if (!button || !status) return;

  let statusTimer;
  const announce = (message) => {
    status.textContent = message;
    status.hidden = false;
    window.clearTimeout(statusTimer);
    statusTimer = window.setTimeout(() => { status.hidden = true; }, 2600);
  };

  const getShareUrl = () => {
    const url = new URL(window.location.href);
    [...url.searchParams.keys()].forEach((key) => {
      if (/^(utm_|fbclid$|gclid$)/i.test(key)) url.searchParams.delete(key);
    });
    return url.toString();
  };

  button.addEventListener('click', async () => {
    const shareData = {
      title: 'ZENURA IGNITE · Indian Market Terminal',
      text: 'Explore the ZENURA IGNITE Indian stock market paper-trading terminal.',
      url: getShareUrl()
    };

    if (navigator.share) {
      try {
        await navigator.share(shareData);
        announce('Share sheet opened');
      } catch (error) {
        if (error && error.name !== 'AbortError') announce('Could not open share sheet');
      }
      return;
    }

    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(shareData.url);
      } else {
        const field = document.createElement('textarea');
        field.value = shareData.url;
        field.setAttribute('readonly', '');
        field.style.position = 'fixed';
        field.style.opacity = '0';
        document.body.appendChild(field);
        field.select();
        const copied = document.execCommand('copy');
        field.remove();
        if (!copied) throw new Error('Clipboard unavailable');
      }
      announce('Page link copied');
    } catch {
      announce('Sharing is not available in this browser');
    }
  });
})();
