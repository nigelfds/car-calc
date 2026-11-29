// The (i) beside a field's label. Each one is a button with aria-controls
// naming a .help-note; a tap shows or hides that note inline, under the field,
// so the explanation never covers the number it explains.

export function toggleHelpTip(root, button) {
  const note = root.querySelector(`#${button.getAttribute('aria-controls')}`);
  if (!note) return;
  const open = button.getAttribute('aria-expanded') !== 'true';
  button.setAttribute('aria-expanded', open ? 'true' : 'false');
  note.hidden = !open;
}

export function bindHelpTips(root) {
  root.addEventListener('click', event => {
    const button = event.target.closest?.('.help-tip');
    if (button) {
      event.preventDefault();
      toggleHelpTip(root, button);
    }
  });
}
