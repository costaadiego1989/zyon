const search = document.getElementById('glossary-search');
const terms = [...document.querySelectorAll('[data-term]')];
const normalize = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const index = terms.map(el => ({ el, text: normalize(el.textContent) }));
function filter() {
  const query = normalize(search.value.trim()); let visible = 0;
  for (const term of index) { term.el.hidden = !term.text.includes(query); if (!term.el.hidden) visible++; }
  document.getElementById('glossary-count').textContent = `${visible} de ${terms.length} termos`;
  document.getElementById('glossary-empty').hidden = visible > 0;
}
search.addEventListener('input', filter);
document.querySelector('.term-index').addEventListener('click', event => { if (event.target.closest('a')) { search.value = ''; filter(); } });
function revealFragment() {
  const term = terms.find(el => '#' + el.id === location.hash);
  if (term?.hidden) { search.value = ''; filter(); term.scrollIntoView(); }
}
window.addEventListener('hashchange', revealFragment); revealFragment();
