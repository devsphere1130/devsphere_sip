import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { Field, Select } from './components.jsx';

function accountMatches(row, query) {
  const terms = query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const values = [row.name, row.email, row.username, row.relationship, row.id].map((value) => String(value ?? '').toLowerCase());
  return terms.every((term) => values.some((value) => value.includes(term)));
}

export function SearchAccountPicker({ accounts, selected, setSelected, label = 'Search clients', disabled = false, familyMember = false }) {
  const listId = useId();
  const current = accounts.find((row) => String(row.id) === selected);
  const [query, setQuery] = useState(() => current?.name ?? '');
  const [searching, setSearching] = useState(false);
  const [active, setActive] = useState(-1);
  const term = query.trim();
  const matching = !disabled && searching && /[\p{L}\p{N}]/u.test(term)
    ? accounts.filter((row) => accountMatches(row, term)) : [];
  const expanded = matching.length > 0;
  const activeId = expanded && matching[active] ? listId + '-' + matching[active].id : undefined;

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
  }, [activeId]);

  function choose(row) {
    setSelected(String(row.id));
    setQuery(row.name);
    setSearching(false);
    setActive(-1);
  }

  function onKeyDown(event) {
    if (event.key === 'Escape' && expanded) {
      event.preventDefault();
      event.stopPropagation();
      setSearching(false);
      setActive(-1);
    } else if (expanded && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const last = matching.length - 1;
      setActive((index) => event.key === 'ArrowDown' ? Math.min(index + 1, last) : index <= 0 ? last : index - 1);
    } else if (event.key === 'Enter' && activeId) {
      event.preventDefault();
      choose(matching[active]);
    }
  }

  return <div className="portal-account-search">
    <Field label={label}><span className="portal-search-input">
      <Search size={16} aria-hidden="true" />
      <input type="search" role="combobox" aria-autocomplete="list" aria-expanded={expanded} disabled={disabled}
        aria-controls={expanded ? listId : undefined} aria-activedescendant={activeId} autoComplete="off"
        placeholder={familyMember ? "Name, relationship, email, or ID" : "Name, email, or ID (e.g. jay-1)"} value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setSelected('');
          setSearching(true);
          setActive(-1);
        }}
        onFocus={() => { if (!selected) setSearching(true); }}
        onBlur={() => { setSearching(false); setActive(-1); }}
        onKeyDown={onKeyDown} />
    </span></Field>
    {expanded && <ul className="portal-account-results portal-account-dropdown" id={listId}
      role="listbox" aria-label={familyMember ? "Matching family members" : "Matching client accounts"}>
      {matching.map((row, index) => <li className="portal-account-result" key={row.id} id={listId + '-' + row.id}
        role="option" aria-selected={active === index} onMouseDown={(event) => event.preventDefault()} onClick={() => choose(row)}>
        <span>{row.name} &middot; {row.id}</span>
        {familyMember ? <small>{row.relationship}</small> : row.email && <small>{row.email}</small>}
      </li>)}
    </ul>}
    {searching && term && !expanded && <small role="status">{familyMember ? "No matching family members." : "No matching client accounts."}</small>}
    {current && <small role="status">{familyMember ? "Selected member" : "Selected account"}: {current.name} &middot; {current.id}</small>}
  </div>;
}

export function AccountPicker({ accounts, selected, setSelected, label = 'Select client account', all = false, autoSelectSingle = false, inlineOptions = false, searchInsideDropdown = false }) {
  const dropdownListId = useId();
  const [query, setQuery] = useState('');
  const [dropdownQuery, setDropdownQuery] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef(null);
  const dropdownInputRef = useRef(null);
  const normalizedQuery = query.trim().toLowerCase();
  const matching = accounts.filter((row) => accountMatches(row, normalizedQuery));
  const normalizedDropdownQuery = dropdownQuery.trim();
  const dropdownMatching = accounts.filter((row) => accountMatches(row, normalizedDropdownQuery));
  const current = accounts.find((row) => String(row.id) === String(selected));
  const visibleAccounts = current && !matching.some((row) => row.id === current.id) ? [current, ...matching] : matching;
  const emptyChoice = normalizedQuery && !matching.length ? 'No matching accounts' : all ? 'All Clients' : 'Choose a client account';
  const choices = [
    ['', emptyChoice],
    ...visibleAccounts.map((row) => [row.id, row.name + ' · ' + row.id]),
  ];
  const updateQuery = (value) => {
    setQuery(value);
    if (!autoSelectSingle || !value.trim()) return;
    const results = accounts.filter((row) => accountMatches(row, value.trim()));
    if (results.length === 1) setSelected(String(results[0].id));
    else if (selected && !results.some((row) => String(row.id) === String(selected))) setSelected('');
  };
  const searchFeedback = normalizedQuery && (matching.length === 0 ? 'No matching client accounts.'
    : matching.length === 1 ? autoSelectSingle ? matching[0].name + ' selected.' : '1 matching account. Choose it from the list.'
      : `${matching.length} matching accounts. Choose one from the list.`);
  useEffect(() => {
    if (!dropdownOpen) return undefined;
    dropdownInputRef.current?.focus();
    const closeOutside = (event) => {
      if (!dropdownRef.current?.contains(event.target)) setDropdownOpen(false);
    };
    document.addEventListener('mousedown', closeOutside);
    return () => document.removeEventListener('mousedown', closeOutside);
  }, [dropdownOpen]);

  if (searchInsideDropdown) {
    const selectedLabel = current ? current.name + ' · ' + current.id : all ? 'All Clients' : 'Choose a client account';
    const choose = (value) => {
      setSelected(String(value));
      setDropdownQuery('');
      setDropdownOpen(false);
    };
    return <div className="portal-account-picker portal-account-picker--search-dropdown" ref={dropdownRef}>
      <div className="portal-field">
        <span>{label}</span>
        <button type="button" className="portal-account-trigger" aria-haspopup="listbox" aria-expanded={dropdownOpen}
          aria-controls={dropdownOpen ? dropdownListId : undefined}
          onClick={() => { setDropdownQuery(''); setDropdownOpen((open) => !open); }}>
          <span>{selectedLabel}</span><ChevronDown size={16} aria-hidden="true" />
        </button>
      </div>
      {dropdownOpen && <div className="portal-account-popover">
        <span className="portal-search-input"><Search size={16} aria-hidden="true" />
          <input ref={dropdownInputRef} type="search" aria-label="Search clients" placeholder="Search by name, email, or ID"
            value={dropdownQuery} onChange={(event) => setDropdownQuery(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Escape') setDropdownOpen(false); }} />
        </span>
        <ul id={dropdownListId} className="portal-account-results portal-account-dropdown" role="listbox" aria-label="Client accounts">
          {all && <li><button type="button" role="option" aria-selected={!selected} className="portal-account-result"
            onClick={() => choose('')}><span>All Clients</span></button></li>}
          {dropdownMatching.map((row) => <li key={row.id}>
            <button type="button" role="option" aria-selected={String(selected) === String(row.id)}
              className="portal-account-result" onClick={() => choose(row.id)}>
              <span>{row.name} · {row.id}</span>{row.email && <small>{row.email}</small>}
            </button>
          </li>)}
          {!all && !dropdownMatching.length && <li className="portal-empty">No matching client accounts.</li>}
          {all && normalizedDropdownQuery && !dropdownMatching.length && <li className="portal-empty">No matching client accounts.</li>}
        </ul>
      </div>}
    </div>;
  }
  const searchField = <Field label="Search clients"><span className="portal-account-search">
    <span className="portal-search-input"><Search size={16} aria-hidden="true" />
      <input type="search" placeholder="Name, email, or ID (e.g. jay-1)" value={query}
        onChange={(event) => updateQuery(event.target.value)} />
    </span>
    {searchFeedback && <small role="status">{searchFeedback}</small>}
  </span></Field>;
  if (inlineOptions) return <div className="portal-account-picker portal-account-picker--inline">
    {searchField}
    <div className="portal-account-results" role="group" aria-label="Matching client accounts">
      {matching.length ? matching.map((row) => <button key={row.id} type="button" className="portal-account-result"
        aria-pressed={String(selected) === String(row.id)} onClick={() => setSelected(String(row.id))}>
        <span>{row.name} · {row.id}</span>{row.email && <small>{row.email}</small>}
      </button>) : <p className="portal-empty">No matching client accounts.</p>}
    </div>
  </div>;
  return <div className="portal-account-picker">
    {searchField}
    <Select label={label} value={selected} title={current ? current.name + ' · ' + current.id : emptyChoice}
      onChange={(event) => { setSelected(event.target.value); setQuery(''); }} choices={choices} />
  </div>;
}
