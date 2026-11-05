const ENDPOINT = '/api/barangays';
const MAX_RESULTS = 25;

let barangayPromise;

function loadBarangays() {
  barangayPromise ??= fetch(ENDPOINT, {
    headers: { Accept: 'application/json' },
  })
    .then((response) => (response.ok ? response.json() : []))
    .catch(() => []);
  return barangayPromise;
}

const normalize = (value) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

function search(items, rawQuery) {
  const tokens = normalize(rawQuery.trim()).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];

  const matches = [];
  for (const item of items) {
    const haystack = normalize(item);
    if (!tokens.every((token) => haystack.includes(token))) continue;

    const barangayName = haystack.split(', ')[0];
    const rank = barangayName.startsWith(tokens[0])
      ? 0
      : barangayName.includes(tokens[0])
        ? 1
        : 2;
    matches.push({ item, rank });
  }

  return matches
    .sort(
      (left, right) =>
        left.rank - right.rank || left.item.localeCompare(right.item),
    )
    .slice(0, MAX_RESULTS)
    .map((entry) => entry.item);
}

let panelCounter = 0;

function createPanel(input) {
  const host = input.parentElement;
  host.classList.add('relative');

  panelCounter += 1;
  const panel = document.createElement('ul');
  panel.id = `barangay-suggestions-${panelCounter}`;
  panel.className =
    'absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-green-200 bg-white py-1 text-left shadow-lg';
  panel.setAttribute('role', 'listbox');
  panel.hidden = true;
  host.append(panel);
  return panel;
}

function renderPanel(panel, matches, activeIndex) {
  panel.replaceChildren();

  if (matches.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'px-3 py-2 text-sm text-gray-600';
    empty.textContent = 'No barangay matches your search.';
    panel.append(empty);
    return;
  }

  matches.forEach((item, index) => {
    const [barangayName, ...rest] = item.split(', ');
    const option = document.createElement('li');
    option.id = `${panel.id}-option-${index}`;
    option.dataset.value = item;
    option.setAttribute('role', 'option');
    option.setAttribute(
      'aria-selected',
      index === activeIndex ? 'true' : 'false',
    );
    option.className = `cursor-pointer px-3 py-2 text-sm ${
      index === activeIndex ? 'bg-green-100' : 'hover:bg-green-50'
    }`;

    const name = document.createElement('span');
    name.className = 'font-medium text-green-950';
    name.textContent = barangayName;

    option.append(name);
    if (rest.length > 0) {
      const location = document.createElement('span');
      location.className = 'text-gray-600';
      location.textContent = `, ${rest.join(', ')}`;
      option.append(location);
    }

    panel.append(option);
  });
}

function initField(root, items) {
  const input = root.querySelector('[data-barangay-input]');
  if (!input) return;

  const multiple = root.dataset.multiple === 'true';
  const fieldName = root.dataset.name ?? input.name;
  const initialValue = input.value.trim();
  const known = new Set(items);
  const panel = createPanel(input);
  const chips = multiple ? root.querySelector('[data-barangay-chips]') : null;
  const values = multiple ? root.querySelector('[data-barangay-values]') : null;
  const selected = new Set(
    multiple
      ? [...root.querySelectorAll('[data-barangay-chip]')].map(
          (chip) => chip.dataset.value,
        )
      : [],
  );

  let matches = [];
  let activeIndex = 0;

  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', panel.id);

  const close = () => {
    panel.hidden = true;
    input.setAttribute('aria-expanded', 'false');
  };

  const syncChips = () => {
    if (!chips || !values) return;
    chips.replaceChildren();
    values.replaceChildren();

    for (const value of selected) {
      const chip = document.createElement('span');
      chip.className =
        'inline-flex items-center gap-2 rounded-full bg-green-100 px-3 py-1 text-sm text-green-900';
      chip.dataset.barangayChip = '';
      chip.dataset.value = value;

      const label = document.createElement('span');
      label.textContent = value;

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className =
        'rounded-full px-1 font-semibold text-green-800 hover:bg-green-200 hover:text-green-950';
      remove.setAttribute('aria-label', `Remove ${value}`);
      remove.textContent = '\u00d7';
      remove.addEventListener('click', () => {
        selected.delete(value);
        syncChips();
        input.focus();
      });

      chip.append(label, remove);
      chips.append(chip);

      const hidden = document.createElement('input');
      hidden.type = 'hidden';
      hidden.name = fieldName;
      hidden.value = value;
      values.append(hidden);
    }
  };

  const pick = (value) => {
    if (multiple) {
      selected.add(value);
      input.value = '';
      syncChips();
      hide();
      input.focus();
      return;
    }

    input.value = value;
    input.setCustomValidity('');
    input.dispatchEvent(new Event('change', { bubbles: true }));
    close();
    input.focus();
  };

  const hide = () => {
    matches = [];
    close();
  };

  const refresh = () => {
    const query = input.value.trim();
    if (!query) {
      hide();
      return;
    }

    const pool = multiple ? items.filter((item) => !selected.has(item)) : items;
    matches = search(pool, query);
    activeIndex = 0;
    renderPanel(panel, matches, activeIndex);
    panel.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    if (matches.length > 0) {
      input.setAttribute('aria-activedescendant', `${panel.id}-option-0`);
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  };

  const move = (step) => {
    if (panel.hidden || matches.length === 0) return;
    activeIndex = (activeIndex + step + matches.length) % matches.length;
    renderPanel(panel, matches, activeIndex);
    input.setAttribute(
      'aria-activedescendant',
      `${panel.id}-option-${activeIndex}`,
    );
  };

  const validate = () => {
    if (multiple) return;
    const value = input.value.trim();
    if (!value || value === initialValue || known.has(value)) {
      input.setCustomValidity('');
      return;
    }
    input.setCustomValidity('Choose a barangay from the suggestions.');
  };

  input.addEventListener('input', () => {
    input.setCustomValidity('');
    refresh();
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (panel.hidden) refresh();
      else move(1);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      move(-1);
      return;
    }
    if (event.key === 'Enter') {
      if (!panel.hidden && matches.length > 0) {
        event.preventDefault();
        pick(matches[activeIndex]);
      }
      return;
    }
    if (event.key === 'Escape') {
      hide();
      return;
    }
    if (event.key === 'Tab') hide();
  });

  panel.addEventListener('mousedown', (event) => {
    const option = event.target.closest?.('[data-value]');
    if (!option) return;
    event.preventDefault();
    pick(option.dataset.value);
  });

  input.addEventListener('blur', () => {
    validate();
    setTimeout(hide, 120);
  });

  if (multiple) {
    syncChips();
  }
}

export function initBarangayAutocomplete() {
  const roots = [...document.querySelectorAll('[data-barangay-autocomplete]')];
  if (roots.length === 0) return;

  loadBarangays().then((items) => {
    if (!Array.isArray(items) || items.length === 0) return;
    for (const root of roots) initField(root, items);
  });
}
