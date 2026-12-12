try {
  document.documentElement.dataset.theme =
    localStorage.getItem('theme-v1') === 'light' ? 'light' : 'dark';
} catch (e) {
  document.documentElement.dataset.theme = 'dark';
}
