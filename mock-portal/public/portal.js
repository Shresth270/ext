// Client behaviour of the mock portal: collapsible sections, Add / Remove
// repeatable blocks, file tiles, Show password, terms dialog, conditional field.
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

  $$('.sf-section .toggle').forEach((b) => b.addEventListener('click', () => b.closest('.sf-section').classList.toggle('collapsed')));
  const expand = $('#expandAll');
  if (expand) expand.addEventListener('click', () => $$('.sf-section').forEach((s) => s.classList.remove('collapsed')));
  const collapse = $('#collapseAll');
  if (collapse) collapse.addEventListener('click', () => $$('.sf-section').forEach((s) => s.classList.add('collapsed')));

  function wireRemove(scope) {
    $$('.remove', scope).forEach((btn) =>
      btn.addEventListener('click', () => {
        const blocks = btn.closest('.blocks');
        btn.closest('.block').remove();
        if (!$('.block', blocks)) blocks.innerHTML = '<p class="empty"><em>There are no items in this section.</em></p>';
      })
    );
  }
  wireRemove(document);

  $$('button.add').forEach((btn) =>
    btn.addEventListener('click', () => {
      const name = btn.dataset.add;
      const blocks = $(`.blocks[data-blocks="${name}"]`);
      const i = Number(blocks.dataset.next || 0);
      blocks.dataset.next = String(i + 1);
      const empty = $('.empty', blocks);
      if (empty) empty.remove();
      const html = $(`#tpl-${name}`).innerHTML.replace(/__i__/g, String(i));
      const wrap = document.createElement('div');
      wrap.innerHTML = html;
      const block = wrap.firstElementChild;
      blocks.appendChild(block);
      wireRemove(block);
    })
  );

  $$('button.pick').forEach((b) => b.addEventListener('click', () => document.getElementById(b.dataset.pick).click()));
  $$('input[type="file"]').forEach((input) =>
    input.addEventListener('change', () => {
      const span = $(`.filename[data-for="${input.id}"]`);
      if (span) span.textContent = input.files.length ? input.files[0].name : '';
    })
  );

  $$('button.show').forEach((b) =>
    b.addEventListener('click', () => {
      const input = document.getElementById(b.dataset.show);
      input.type = input.type === 'password' ? 'text' : 'password';
      b.textContent = input.type === 'password' ? 'Show' : 'Hide';
    })
  );

  const link = $('#termsLink');
  if (link) {
    const dialog = $('#termsDialog');
    link.addEventListener('click', (e) => {
      e.preventDefault();
      dialog.hidden = false;
    });
    $('#termsAccept').addEventListener('click', () => {
      $('#termsAccepted').value = 'yes';
      $('#termsState').textContent = '✓ Accepted';
      dialog.hidden = true;
    });
    $('#termsDecline').addEventListener('click', () => {
      $('#termsAccepted').value = '';
      $('#termsState').textContent = '';
      dialog.hidden = true;
    });
  }

  const passport = $('#passport');
  if (passport) passport.addEventListener('change', () => ($('#passportExpiryWrap').hidden = passport.value !== 'Yes'));
})();
