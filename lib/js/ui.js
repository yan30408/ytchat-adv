"use strict";
// UI
// ------------------------------
function resolveCloudAssetUrl(url) {
  return resolveDropboxAssetUrl(resolveGoogleDriveAssetUrl(url));
}
function resolveGoogleDriveAssetUrl(url) {
  if (
      url.match(/^https?:\/\/drive\.google\.com\/file\/d\/(.+)\/view\?usp=(?:sharing|(?:share|drive)_link)$/) ||
      url.match(/^https?:\/\/drive\.google\.com\/uc\?(?:.+&)?id=(.+?)(?:$|&)/)
  ) {
    return `${location.origin}${location.pathname}lib/php/download_asset.php?url=${url}`;
  }

  return url;
}
function resolveDropboxAssetUrl(url) {
  if (url.match(/^https?:\/\/www\.dropbox\.com\/.+[?&]dl=0$/)) {
    return url.replace(/dl=0$/, 'dl=1');
  }

  return url;
}

/**
 * @param {string|number|boolean|null|undefined} raw
 * @return {'public'|'secret'|'unknown'}
 */
function normalizeStatusVisibility(raw) {
  if (raw === 'unknown') {
    return 'unknown';
  }
  if (raw === 'secret' || raw === 1 || raw === '1' || raw === true) {
    return 'secret';
  }
  return 'public';
}

/**
 * 指定ユニットのステータス・メモの表示状態を一括で更新する。
 * @param {string} unitName
 * @param {'public'|'secret'|'unknown'} targetVisibility
 */
function applyUnitVisibilityBulk(unitName, targetVisibility) {
  const normalized = normalizeStatusVisibility(targetVisibility);
  if (!unitName || !unitList[unitName]) {
    return;
  }
  const unitId = unitList[unitName]['id'];
  if (!unitId) {
    return;
  }
  const sheet = document.getElementById(`sheet-unit-${unitId}`);
  if (!sheet) {
    return;
  }

  sheet.querySelectorAll('.status-visibility-toggle').forEach(select => {
    select.value = normalized;
    const parent = select.closest('.dice-button');
    if (parent) {
      parent.dataset.visibility = normalized;
    }
  });

  const memoVisibilitySelect = sheet.querySelector('.memo-visibility-toggle');
  if (memoVisibilitySelect) {
    memoVisibilitySelect.value = normalized;
    const memoContainer = memoVisibilitySelect.closest('.dice-button.memo');
    if (memoContainer) {
      memoContainer.dataset.visibility = normalized;
    }
  }

  unitStatusNameUpdate(unitName);
  if (typeof statusUpdate === 'function') {
    statusUpdate([unitName]);
  }
  if (typeof unitStatusSecretSubmit === 'function') {
    unitStatusSecretSubmit(unitName);
  }
}

const DX3_MODIFIER_FIELDS = ['ダイス修正', 'c値修正', '達成値修正', '攻撃力修正'];
const dx3DirtyModifierUnits = new Set();
const DX3_ROUND_CHECK_SCOPE = {
  'ROUND': 'round',
  'SCENE': 'scene',
  'SCENARIO': 'scenario',
};

function isDx3System() {
  return gameSystem === 'dx3';
}

function normalizeDx3RoundChecks(raw) {
  const source = Array.isArray(raw) ? raw : [];
  return source
      .map(item => {
        if (item == null) {
          return null;
        }
        const sourceItem = typeof item === 'string' ? {'label': item} : item;
        if (sourceItem == null || typeof sourceItem !== 'object') {
          return null;
        }

        const legacy = parseLegacyDx3RoundCheckRule(sourceItem['label']);
        const rawScope = sourceItem['scope'] != null ? sourceItem['scope'] : legacy['scope'];
        const scope = normalizeDx3RoundCheckScope(rawScope);
        const baseLimit = scope === DX3_ROUND_CHECK_SCOPE.ROUND
            ? 1
            : normalizeDx3RoundCheckLimit(sourceItem['limit'] != null ? sourceItem['limit'] : legacy['limit']);
        const applyErbe = scope === DX3_ROUND_CHECK_SCOPE.ROUND
            ? false
            : normalizeDx3RoundCheckApplyErbe(sourceItem['applyErbe'] != null ? sourceItem['applyErbe'] : legacy['applyErbe']);

        const checked = sourceItem['checked'] === true || sourceItem['checked'] === 1 || sourceItem['checked'] === '1';
        const parsedUsed = Number.parseInt((sourceItem['used'] ?? '').toString(), 10);
        const used = Number.isFinite(parsedUsed) && parsedUsed >= 0 ? parsedUsed : (checked ? 1 : 0);
        const labelSource = sourceItem['label'] ?? '';
        const labelText = (sourceItem['scope'] == null && sourceItem['limit'] == null)
            ? legacy['displayLabel']
            : labelSource;

        return {
          'label': (labelText ?? '').toString().trim(),
          'scope': scope,
          'limit': baseLimit,
          'applyErbe': applyErbe,
          'used': used,
          'checked': used > 0,
        };
      })
      .filter(item => item != null);
}

function normalizeDx3RoundChecksVisibility(raw) {
  if (raw === 'hide' || raw === 'hidden' || raw === 0 || raw === '0' || raw === false) {
    return 'hide';
  }
  return 'show';
}

function normalizeDx3RoundChecksLimitVisibility(raw) {
  if (raw === 'hide' || raw === 'hidden' || raw === 0 || raw === '0' || raw === false) {
    return 'hide';
  }
  return 'show';
}

function isDx3InternalStatusName(rawName) {
  if (!isDx3System()) {
    return false;
  }
  const name = (rawName ?? '').toString().trim();
  return /^roundChecks/i.test(name) || /^modifiers/i.test(name);
}

function isReservedUnitStatusNameInUi(rawName) {
  const normalized = (rawName ?? '').toString().trim().toLowerCase();
  return normalized === 'owneruserid' || normalized === 'oweneruserid';
}

function isInternalUnitStatusNameInUi(rawName) {
  return isDx3InternalStatusName(rawName) || isReservedUnitStatusNameInUi(rawName);
}

function getDx3RoundCheckDisplayModeByVisibility(visibility, limitVisibility) {
  if (normalizeDx3RoundChecksVisibility(visibility) === 'hide') {
    return 'hide';
  }
  return normalizeDx3RoundChecksLimitVisibility(limitVisibility) === 'hide' ? 'hide-limit' : 'show';
}

function normalizeDx3RoundCheckLimit(raw) {
  const parsed = Number.parseInt((raw ?? '').toString(), 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return 1;
  }
  return parsed;
}

function normalizeDx3RoundCheckApplyErbe(raw) {
  return raw === true || raw === 1 || raw === '1' || raw === 'true' || raw === 'on' || raw === 'yes';
}

function normalizeDx3Text(text) {
  const source = (text ?? '').toString();
  const converted = typeof toHalfWidth === 'function' ? toHalfWidth(source) : source;
  return converted.trim();
}

function getDx3StatusCurrentValue(unitName, candidates) {
  if (!unitName || !unitList[unitName] || !Array.isArray(candidates)) {
    return null;
  }

  const candidateSet = new Set(candidates.map(name => normalizeDx3Text(name).toLowerCase()));
  const unit = unitList[unitName];
  const statusNames = unit['sttnames'] || [];
  for (const statusName of statusNames) {
    const normalizedName = normalizeDx3Text(statusName).toLowerCase();
    if (!candidateSet.has(normalizedName)) {
      continue;
    }
    const rawValue = unit['status'] ? unit['status'][statusName] : null;
    if (rawValue == null) {
      continue;
    }
    const [currentValue,] = rawValue.toString().split('/');
    const parsed = Number.parseInt(currentValue, 10);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }

  return null;
}

function getDx3ErbeBonusFromErosion(erosionValue) {
  const value = Number.parseInt((erosionValue ?? '').toString(), 10);
  if (!Number.isFinite(value)) {
    return 0;
  }
  if (value >= 300) { return 3; }
  if (value >= 260) { return 3; }
  if (value >= 220) { return 3; }
  if (value >= 190) { return 2; }
  if (value >= 160) { return 2; }
  if (value >= 130) { return 1; }
  if (value >= 100) { return 1; }
  return 0;
}

function getDx3ErbeBonus(unitName) {
  const explicitErbe = getDx3StatusCurrentValue(unitName, ['ErBE']);
  if (explicitErbe != null) {
    return Math.max(explicitErbe, 0);
  }
  const erosion = getDx3StatusCurrentValue(unitName, ['侵蝕', '侵蝕率', 'erosion']);
  return Math.max(getDx3ErbeBonusFromErosion(erosion), 0);
}

function parseDx3RoundCheckRuleToken(rawRule) {
  const normalizedRule = normalizeDx3Text(rawRule).replace(/\s+/g, '');
  if (!normalizedRule) {
    return null;
  }

  if (/^r$/i.test(normalizedRule)) {
    return {
      'scope': DX3_ROUND_CHECK_SCOPE.ROUND,
      'limit': 1,
      'applyErbe': false,
    };
  }

  const scopedRuleMatch = normalizedRule.match(/^([sS])(\d+)(?:([Ee]?[Ll][Vv]))?$/);
  if (scopedRuleMatch) {
    const scopeToken = scopedRuleMatch[1];
    const baseLimit = Number.parseInt(scopedRuleMatch[2], 10);
    if (!Number.isFinite(baseLimit) || baseLimit < 0) {
      return null;
    }
    return {
      'scope': scopeToken === 's' ? DX3_ROUND_CHECK_SCOPE.SCENE : DX3_ROUND_CHECK_SCOPE.SCENARIO,
      'limit': baseLimit,
      'applyErbe': !!scopedRuleMatch[3],
    };
  }

  const legacyElvMatch = normalizedRule.match(/^([sS])[Ee][Ll][Vv]$/);
  if (legacyElvMatch) {
    return {
      'scope': legacyElvMatch[1] === 's' ? DX3_ROUND_CHECK_SCOPE.SCENE : DX3_ROUND_CHECK_SCOPE.SCENARIO,
      'limit': 1,
      'applyErbe': true,
    };
  }

  return null;
}

function parseLegacyDx3RoundCheckRule(rawLabel) {
  const labelText = (rawLabel ?? '').toString();
  const normalizedLabel = normalizeDx3Text(labelText);

  const suffixMatch = normalizedLabel.match(/^(.*?)\s*\/\s*([Rr]|[sS]\s*(?:\d+\s*(?:[Ee]?[Ll][Vv])?|[Ee][Ll][Vv]))\s*$/);
  if (suffixMatch) {
    const suffixLabel = (suffixMatch[1] ?? '').trim();
    const suffixRule = parseDx3RoundCheckRuleToken(suffixMatch[2]);
    if (suffixLabel && suffixRule) {
      return {
        'scope': suffixRule['scope'],
        'limit': suffixRule['limit'],
        'displayLabel': suffixLabel,
        'applyErbe': suffixRule['applyErbe'],
      };
    }
  }

  const prefixMatch = normalizedLabel.match(/^([RrSs])\s*([0-9]+(?:\s*(?:[Ee]?[Ll][Vv]))?|[Ee][Ll][Vv])\b(?:\s*[:：]\s*|\s+)?(.*)$/);
  if (prefixMatch) {
    const prefixRule = parseDx3RoundCheckRuleToken(`${prefixMatch[1]}${prefixMatch[2]}`);
    if (prefixRule) {
      const explicitLabel = (prefixMatch[3] ?? '').trim();
      return {
        'scope': prefixRule['scope'],
        'limit': prefixRule['limit'],
        'displayLabel': explicitLabel || labelText.trim(),
        'applyErbe': prefixRule['applyErbe'],
      };
    }
  }

  return {
    'scope': DX3_ROUND_CHECK_SCOPE.ROUND,
    'limit': 1,
    'displayLabel': labelText.trim(),
    'applyErbe': false,
  };
}

function resolveDx3RoundCheckItem(unitName, item) {
  const normalized = item && typeof item === 'object' ? item : {};
  const scope = normalizeDx3RoundCheckScope(normalized['scope']);
  const baseLimit = scope === DX3_ROUND_CHECK_SCOPE.ROUND ? 1 : normalizeDx3RoundCheckLimit(normalized['limit']);
  const applyErbe = scope === DX3_ROUND_CHECK_SCOPE.ROUND ? false : normalizeDx3RoundCheckApplyErbe(normalized['applyErbe']);

  const erbeBonus = applyErbe ? getDx3ErbeBonus(unitName) : 0;
  const max = Math.max(baseLimit + erbeBonus, 0);
  const parsedUsed = Number.parseInt((normalized['used'] ?? '').toString(), 10);
  const fallbackUsed = normalized['checked'] ? 1 : 0;
  const usedRaw = Number.isFinite(parsedUsed) && parsedUsed >= 0 ? parsedUsed : fallbackUsed;
  const used = Math.max(Math.min(usedRaw, max), 0);
  const scopeLabel =
      scope === DX3_ROUND_CHECK_SCOPE.SCENE
          ? 'シーン'
          : (scope === DX3_ROUND_CHECK_SCOPE.SCENARIO ? 'シナリオ' : 'ラウンド');
  return {
    'scope': scope,
    'scopeLabel': scopeLabel,
    'baseLimit': baseLimit,
    'applyErbe': applyErbe,
    'erbeBonus': erbeBonus,
    'max': max,
    'used': used,
    'label': (normalized['label'] ?? '').toString(),
    'displayLabel': (normalized['label'] ?? '').toString().trim(),
    'isLimitReached': max > 0 ? used >= max : true,
    'checked': used > 0,
  };
}

function normalizeDx3RoundCheckScope(scope) {
  if (scope === DX3_ROUND_CHECK_SCOPE.SCENE) {
    return DX3_ROUND_CHECK_SCOPE.SCENE;
  }
  if (scope === DX3_ROUND_CHECK_SCOPE.SCENARIO) {
    return DX3_ROUND_CHECK_SCOPE.SCENARIO;
  }
  return DX3_ROUND_CHECK_SCOPE.ROUND;
}

function resetDx3RoundChecksByScope(scope) {
  if (!isDx3System()) {
    return [];
  }

  const targetScope = normalizeDx3RoundCheckScope(scope);
  const changed = [];
  Object.keys(unitList).forEach(unitName => {
    if (!unitList[unitName]) {
      return;
    }
    ensureDx3UnitData(unitName);
    let changedInUnit = false;
    unitList[unitName]['roundChecks'].forEach((item, index) => {
      const resolved = resolveDx3RoundCheckItem(unitName, item);
      if (resolved['scope'] !== targetScope) {
        return;
      }
      const beforeUsed = Number.parseInt((item['used'] ?? '').toString(), 10);
      const normalizedBeforeUsed = Number.isFinite(beforeUsed) && beforeUsed >= 0
          ? beforeUsed
          : (item['checked'] ? 1 : 0);
      if (normalizedBeforeUsed === 0 && item['checked'] === false) {
        return;
      }
      unitList[unitName]['roundChecks'][index]['used'] = 0;
      unitList[unitName]['roundChecks'][index]['checked'] = false;
      changedInUnit = true;
    });

    if (changedInUnit) {
      changed.push(unitName);
    }
  });

  return changed;
}

function isDx3SceneSwitchMessage(text) {
  if (!isDx3System()) {
    return false;
  }
  const source = (text ?? '').toString().replace(/<br\s*\/?\s*>/gi, '\n');
  return /(?:^|\n)\s*##\s*Scene\s*[:：]/i.test(source);
}

function normalizeDx3ModifierValue(raw) {
  const value = Number.parseInt((raw ?? 0).toString(), 10);
  return Number.isFinite(value) ? value : 0;
}

function parseDx3ModifierInput(raw) {
  const text = (raw ?? '').toString().trim();
  if (!text.match(/^[+-]?\d+$/)) {
    return null;
  }
  return normalizeDx3ModifierValue(text);
}

function markDx3ModifiersDirty(unitName) {
  if (!unitName || !unitList[unitName]) {
    return;
  }
  dx3DirtyModifierUnits.add(unitName);
}

function submitDx3Modifiers(unitName) {
  if (!unitName || !unitList[unitName]) {
    return;
  }
  dx3DirtyModifierUnits.delete(unitName);
  unitStatusSecretSubmit(unitName);
}

function makeDefaultDx3Modifiers() {
  const temporary = {};
  const permanent = {};
  DX3_MODIFIER_FIELDS.forEach(label => {
    temporary[label] = 0;
    permanent[label] = 0;
  });
  return {'temporary': temporary, 'permanent': permanent};
}

function normalizeDx3Modifiers(raw) {
  const normalized = makeDefaultDx3Modifiers();
  if (raw == null || typeof raw !== 'object') {
    return normalized;
  }
  ['temporary', 'permanent'].forEach(column => {
    const source = raw[column];
    if (source == null || typeof source !== 'object') {
      return;
    }
    DX3_MODIFIER_FIELDS.forEach(label => {
      normalized[column][label] = normalizeDx3ModifierValue(source[label]);
    });
  });
  return normalized;
}

function ensureDx3UnitData(unitName) {
  if (!unitName || !unitList[unitName]) {
    return;
  }
  unitList[unitName]['roundChecks'] = normalizeDx3RoundChecks(unitList[unitName]['roundChecks']);
  unitList[unitName]['roundChecksVisibility'] = normalizeDx3RoundChecksVisibility(unitList[unitName]['roundChecksVisibility']);
  unitList[unitName]['roundChecksLimitVisibility'] = normalizeDx3RoundChecksLimitVisibility(unitList[unitName]['roundChecksLimitVisibility']);
  unitList[unitName]['modifiers'] = normalizeDx3Modifiers(unitList[unitName]['modifiers']);
}

function setDx3RoundCheckUsed(unitName, index, nextUsed) {
  if (!unitName || !unitList[unitName]) {
    return;
  }
  ensureDx3UnitData(unitName);
  if (!unitList[unitName]['roundChecks'][index]) {
    return;
  }

  const resolved = resolveDx3RoundCheckItem(unitName, unitList[unitName]['roundChecks'][index]);
  const parsed = Number.parseInt((nextUsed ?? '').toString(), 10);
  const normalized = Number.isFinite(parsed) ? parsed : resolved['used'];
  const clamped = Math.max(0, Math.min(normalized, resolved['max']));
  unitList[unitName]['roundChecks'][index]['used'] = clamped;
  unitList[unitName]['roundChecks'][index]['checked'] = clamped > 0;
}

function parseDx3RoundCheckLimitInput(raw) {
  const text = normalizeDx3Text(raw);
  if (text === '') {
    return null;
  }

  const match = text.match(/^(\d+)(?:\s*\/\s*(\d+))?$/);
  if (!match) {
    return null;
  }

  const head = Number.parseInt(match[1], 10);
  if (!Number.isFinite(head) || head < 0) {
    return null;
  }

  if (match[2] == null) {
    return {'limit': head};
  }

  const tail = Number.parseInt(match[2], 10);
  if (!Number.isFinite(tail) || tail < 0) {
    return null;
  }

  return {'used': head, 'limit': tail};
}

function applyDx3RoundCheckCountChange(unitName, index, nextUsed) {
  setDx3RoundCheckUsed(unitName, index, nextUsed);
  refreshDx3RoundChecks(unitName);
  if (typeof statusUpdate === 'function') {
    statusUpdate([unitName]);
  }
  unitStatusSecretSubmit(unitName);
}

function refreshDx3RoundChecks(unitName) {
  if (!isDx3System() || !unitName || !unitList[unitName]) {
    return;
  }
  ensureDx3UnitData(unitName);

  const unitId = unitList[unitName]['id'];
  const panel = document.querySelector(`#sheet-unit-${unitId} .use-check-area`);
  const list = document.querySelector(`#sheet-unit-${unitId} .dx3-round-check-list`);
  if (!list) {
    return;
  }

  const visibility = normalizeDx3RoundChecksVisibility(unitList[unitName]['roundChecksVisibility']);
  const limitVisibility = normalizeDx3RoundChecksLimitVisibility(unitList[unitName]['roundChecksLimitVisibility']);
  const displayMode = getDx3RoundCheckDisplayModeByVisibility(visibility, limitVisibility);
  if (panel) {
    panel.querySelectorAll('.dx3-round-check-display-mode-button').forEach(button => {
      button.classList.toggle('selected', button.dataset.displayMode === displayMode);
    });
  }

  while (list.firstChild) {
    list.removeChild(list.firstChild);
  }

  unitList[unitName]['roundChecks'].forEach((item, index) => {
    const resolved = resolveDx3RoundCheckItem(unitName, item);
    unitList[unitName]['roundChecks'][index]['scope'] = resolved['scope'];
    unitList[unitName]['roundChecks'][index]['limit'] = resolved['baseLimit'];
    unitList[unitName]['roundChecks'][index]['applyErbe'] = resolved['applyErbe'];
    unitList[unitName]['roundChecks'][index]['used'] = resolved['used'];
    unitList[unitName]['roundChecks'][index]['checked'] = resolved['checked'];

    const li = document.createElement('li');
    li.classList.add('dx3-round-check-item');
    li.dataset.scope = resolved['scope'];
    li.dataset.limitReached = resolved['isLimitReached'] ? 'yes' : 'no';

    const scopeSelect = document.createElement('select');
    scopeSelect.classList.add('scope');
    scopeSelect.innerHTML = `
      <option value="round">ラウンド</option>
      <option value="scene">シーン</option>
      <option value="scenario">シナリオ</option>`;
    scopeSelect.value = resolved['scope'];
    scopeSelect.addEventListener('change', event => {
      const nextScope = normalizeDx3RoundCheckScope(event.target.value);
      unitList[unitName]['roundChecks'][index]['scope'] = nextScope;
      if (nextScope === DX3_ROUND_CHECK_SCOPE.ROUND) {
        unitList[unitName]['roundChecks'][index]['limit'] = 1;
        unitList[unitName]['roundChecks'][index]['applyErbe'] = false;
      }
      const updated = resolveDx3RoundCheckItem(unitName, unitList[unitName]['roundChecks'][index]);
      unitList[unitName]['roundChecks'][index]['used'] = updated['used'];
      unitList[unitName]['roundChecks'][index]['checked'] = updated['checked'];
      refreshDx3RoundChecks(unitName);
      if (typeof statusUpdate === 'function') {
        statusUpdate([unitName]);
      }
      unitStatusSecretSubmit(unitName);
    });

    const labelInput = document.createElement('input');
    labelInput.setAttribute('type', 'text');
    labelInput.classList.add('label');
    labelInput.value = item['label'] ?? '';
    labelInput.placeholder = '項目名';
    labelInput.addEventListener('change', event => {
      const normalizedLabel = (event.target.value ?? '').trim();
      event.target.value = normalizedLabel;
      unitList[unitName]['roundChecks'][index]['label'] = normalizedLabel;
      if (typeof statusUpdate === 'function') {
        statusUpdate([unitName]);
      }
      unitStatusSecretSubmit(unitName);
    });

    const usageNode = document.createElement('span');
    usageNode.classList.add('usage');
    usageNode.dataset.limitReached = resolved['isLimitReached'] ? 'yes' : 'no';
    usageNode.textContent = `${resolved['used']}/${resolved['max']}`;
    const tooltipLimit = resolved['scope'] === DX3_ROUND_CHECK_SCOPE.ROUND
        ? 'ラウンド1回まで'
        : (resolved['scope'] === DX3_ROUND_CHECK_SCOPE.SCENE
            ? `シーン中${resolved['max']}回まで`
            : `シナリオ中${resolved['max']}回まで`);
    usageNode.title = `${(resolved['displayLabel'] || '項目').trim()}: ${resolved['used']}/${resolved['max']}（${tooltipLimit}）`;

    const applyErbeLabel = document.createElement('label');
    applyErbeLabel.classList.add('apply-erbe-control');
    const applyErbeCheckbox = document.createElement('input');
    applyErbeCheckbox.setAttribute('type', 'checkbox');
    applyErbeCheckbox.classList.add('apply-erbe');
    applyErbeCheckbox.checked = resolved['applyErbe'];
    const isRoundScope = resolved['scope'] === DX3_ROUND_CHECK_SCOPE.ROUND;
    applyErbeCheckbox.disabled = isRoundScope;
    applyErbeCheckbox.addEventListener('change', event => {
      if (isRoundScope) {
        return;
      }
      unitList[unitName]['roundChecks'][index]['applyErbe'] = event.target.checked;
      const updated = resolveDx3RoundCheckItem(unitName, unitList[unitName]['roundChecks'][index]);
      unitList[unitName]['roundChecks'][index]['used'] = updated['used'];
      unitList[unitName]['roundChecks'][index]['checked'] = updated['checked'];
      refreshDx3RoundChecks(unitName);
      if (typeof statusUpdate === 'function') {
        statusUpdate([unitName]);
      }
      unitStatusSecretSubmit(unitName);
    });
    applyErbeLabel.appendChild(applyErbeCheckbox);

    const limitInput = document.createElement('input');
    limitInput.setAttribute('type', 'text');
    limitInput.classList.add('limit');
    limitInput.placeholder = '5, 3/5 など';
    limitInput.disabled = isRoundScope;
    limitInput.addEventListener('change', event => {
      if (isRoundScope) {
        event.target.value = '';
        return;
      }
      const parsed = parseDx3RoundCheckLimitInput(event.target.value);
      event.target.value = '';
      if (parsed == null) {
        return;
      }
      if (parsed['limit'] != null) {
        unitList[unitName]['roundChecks'][index]['limit'] = normalizeDx3RoundCheckLimit(parsed['limit']);
      }
      if (parsed['used'] != null) {
        unitList[unitName]['roundChecks'][index]['used'] = parsed['used'];
      }
      const updated = resolveDx3RoundCheckItem(unitName, unitList[unitName]['roundChecks'][index]);
      unitList[unitName]['roundChecks'][index]['used'] = updated['used'];
      unitList[unitName]['roundChecks'][index]['checked'] = updated['checked'];
      refreshDx3RoundChecks(unitName);
      if (typeof statusUpdate === 'function') {
        statusUpdate([unitName]);
      }
      unitStatusSecretSubmit(unitName);
    });

    li.append(scopeSelect, labelInput, usageNode, limitInput, applyErbeLabel);
    list.appendChild(li);
  });
}

function refreshDx3Modifiers(unitName) {
  if (!isDx3System() || !unitName || !unitList[unitName]) {
    return;
  }
  ensureDx3UnitData(unitName);

  const unitId = unitList[unitName]['id'];
  const list = document.querySelector(`#sheet-unit-${unitId} .dx3-modifier-list`);
  if (!list) {
    return;
  }

  while (list.firstChild) {
    list.removeChild(list.firstChild);
  }

  DX3_MODIFIER_FIELDS.forEach(label => {
    const li = document.createElement('li');
    li.classList.add('dx3-modifier-item');

    const labelNode = document.createElement('span');
    labelNode.classList.add('label');
    labelNode.textContent = label;

    const temporaryInput = document.createElement('input');
    temporaryInput.setAttribute('type', 'text');
    temporaryInput.classList.add('temporary');
    temporaryInput.inputMode = 'numeric';
    temporaryInput.setAttribute('pattern', '[+-]?\\d*');
    temporaryInput.value = unitList[unitName]['modifiers']['temporary'][label].toString();
    temporaryInput.addEventListener('input', event => {
      const parsed = parseDx3ModifierInput(event.target.value);
      if (parsed == null) {
        return;
      }
      unitList[unitName]['modifiers']['temporary'][label] = parsed;
      markDx3ModifiersDirty(unitName);
    });
    temporaryInput.addEventListener('change', event => {
      const normalized = normalizeDx3ModifierValue(event.target.value);
      unitList[unitName]['modifiers']['temporary'][label] = normalized;
      event.target.value = normalized.toString();
      submitDx3Modifiers(unitName);
    });

    const permanentInput = document.createElement('input');
    permanentInput.setAttribute('type', 'text');
    permanentInput.classList.add('permanent');
    permanentInput.inputMode = 'numeric';
    permanentInput.setAttribute('pattern', '[+-]?\\d*');
    permanentInput.value = unitList[unitName]['modifiers']['permanent'][label].toString();
    permanentInput.addEventListener('input', event => {
      const parsed = parseDx3ModifierInput(event.target.value);
      if (parsed == null) {
        return;
      }
      unitList[unitName]['modifiers']['permanent'][label] = parsed;
      markDx3ModifiersDirty(unitName);
    });
    permanentInput.addEventListener('change', event => {
      const normalized = normalizeDx3ModifierValue(event.target.value);
      unitList[unitName]['modifiers']['permanent'][label] = normalized;
      event.target.value = normalized.toString();
      submitDx3Modifiers(unitName);
    });

    li.append(labelNode, temporaryInput, permanentInput);
    list.appendChild(li);
  });
}

function applyDx3RoundCheckVisibility(unitName, targetVisibility) {
  if (!isDx3System() || !unitName || !unitList[unitName]) {
    return;
  }
  ensureDx3UnitData(unitName);
  const visibility = normalizeDx3RoundChecksVisibility(targetVisibility);
  unitList[unitName]['roundChecksVisibility'] = visibility;
  refreshDx3RoundChecks(unitName);
  if (typeof statusUpdate === 'function') {
    statusUpdate([unitName]);
  }
  unitStatusSecretSubmit(unitName);
}

function applyDx3RoundCheckLimitVisibility(unitName, targetVisibility) {
  if (!isDx3System() || !unitName || !unitList[unitName]) {
    return;
  }
  ensureDx3UnitData(unitName);
  const visibility = normalizeDx3RoundChecksLimitVisibility(targetVisibility);
  unitList[unitName]['roundChecksLimitVisibility'] = visibility;
  refreshDx3RoundChecks(unitName);
  if (typeof statusUpdate === 'function') {
    statusUpdate([unitName]);
  }
  unitStatusSecretSubmit(unitName);
}

function applyDx3RoundCheckDisplayMode(unitName, mode) {
  if (!isDx3System() || !unitName || !unitList[unitName]) {
    return;
  }
  ensureDx3UnitData(unitName);
  if (mode === 'hide') {
    unitList[unitName]['roundChecksVisibility'] = 'hide';
    unitList[unitName]['roundChecksLimitVisibility'] = 'show';
  } else if (mode === 'hide-limit') {
    unitList[unitName]['roundChecksVisibility'] = 'show';
    unitList[unitName]['roundChecksLimitVisibility'] = 'hide';
  } else {
    unitList[unitName]['roundChecksVisibility'] = 'show';
    unitList[unitName]['roundChecksLimitVisibility'] = 'show';
  }
  refreshDx3RoundChecks(unitName);
  if (typeof statusUpdate === 'function') {
    statusUpdate([unitName]);
  }
  unitStatusSecretSubmit(unitName);
}

function refreshDx3Controls(unitName) {
  if (!isDx3System() || !unitName || !unitList[unitName]) {
    return;
  }

  refreshDx3RoundChecks(unitName);
  refreshDx3Modifiers(unitName);
}

function dx3RoundCheckAdd(unitName) {
  if (!isDx3System() || !unitName || !unitList[unitName]) {
    return;
  }
  ensureDx3UnitData(unitName);
  unitList[unitName]['roundChecks'].push({'label': '', 'scope': 'round', 'limit': 1, 'applyErbe': false, 'checked': false, 'used': 0});
  refreshDx3RoundChecks(unitName);
  unitStatusSecretSubmit(unitName);
}

function dx3RoundCheckDel(unitName) {
  if (!isDx3System() || !unitName || !unitList[unitName]) {
    return;
  }
  ensureDx3UnitData(unitName);
  if (unitList[unitName]['roundChecks'].length > 0) {
    unitList[unitName]['roundChecks'].pop();
    refreshDx3RoundChecks(unitName);
    unitStatusSecretSubmit(unitName);
  }
}

function dx3ClearTemporaryModifiers(unitName) {
  if (!isDx3System() || !unitName || !unitList[unitName]) {
    return;
  }
  ensureDx3UnitData(unitName);
  DX3_MODIFIER_FIELDS.forEach(label => {
    unitList[unitName]['modifiers']['temporary'][label] = 0;
  });
  refreshDx3Modifiers(unitName);
  submitDx3Modifiers(unitName);
}

function dx3ClearAllModifiers(unitName) {
  if (!isDx3System() || !unitName || !unitList[unitName]) {
    return;
  }
  ensureDx3UnitData(unitName);
  unitList[unitName]['modifiers'] = makeDefaultDx3Modifiers();
  refreshDx3Modifiers(unitName);
  submitDx3Modifiers(unitName);
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    if (!isDx3System()) {
      return;
    }
    Array.from(dx3DirtyModifierUnits).forEach(unitName => {
      if (unitList[unitName]) {
        unitStatusSecretSubmit(unitName);
      }
    });
  });

  window.DX3_MODIFIER_FIELDS = DX3_MODIFIER_FIELDS;
  window.isDx3System = isDx3System;
  window.normalizeDx3RoundChecks = normalizeDx3RoundChecks;
  window.normalizeDx3RoundChecksVisibility = normalizeDx3RoundChecksVisibility;
  window.normalizeDx3RoundChecksLimitVisibility = normalizeDx3RoundChecksLimitVisibility;
  window.resolveDx3RoundCheckItem = resolveDx3RoundCheckItem;
  window.resetDx3RoundChecksByScope = resetDx3RoundChecksByScope;
  window.isDx3SceneSwitchMessage = isDx3SceneSwitchMessage;
  window.normalizeDx3Modifiers = normalizeDx3Modifiers;
  window.makeDefaultDx3Modifiers = makeDefaultDx3Modifiers;
  window.refreshDx3Controls = refreshDx3Controls;
  window.applyDx3RoundCheckVisibility = applyDx3RoundCheckVisibility;
  window.applyDx3RoundCheckLimitVisibility = applyDx3RoundCheckLimitVisibility;
  window.applyDx3RoundCheckDisplayMode = applyDx3RoundCheckDisplayMode;
  window.applyDx3RoundCheckCountChange = applyDx3RoundCheckCountChange;
  window.dx3RoundCheckAdd = dx3RoundCheckAdd;
  window.dx3RoundCheckDel = dx3RoundCheckDel;
  window.dx3ClearTemporaryModifiers = dx3ClearTemporaryModifiers;
  window.dx3ClearAllModifiers = dx3ClearAllModifiers;
}
// 入力欄拡張 ----------------------------------------
autosize(document.querySelectorAll('.autosize'));
function autosize (elm){
  autosizeSet(elm.length ? elm : [elm]);
}
function autosizeSet (elm){
  elm.forEach(function(obj) {
    obj.addEventListener("input",function(e){ autosizeResize([e.srcElement]); });
  });
}
function autosizeUpdate (elm){
  autosizeResize(elm.length ? elm : [elm]);
}
function autosizeResize (elm){
  elm.forEach(function(obj) {
    if(obj.offsetHeight > obj.scrollHeight){
      obj.style.height = "auto";
    }
    if(obj.offsetHeight < obj.scrollHeight){
      obj.style.height = obj.scrollHeight + "px";
    }
  });
}

// 古いログを削除 ----------------------------------------
let oldLogs = {};
function oldLogHide(tabId){
  const tab = document.getElementById('chat-logs-tab'+tabId);
  const count = tab.childElementCount;
  let needToRefreshHeadlineNavigator = false;
  for (let i = count; i > 40; i--) {
    needToRefreshHeadlineNavigator |= tab.firstElementChild.querySelector('h1, h2, h3, h4, h5, h6') != null;
    oldLogs[tabId].push(tab.firstElementChild);
    tab.removeChild(tab.firstElementChild);
  }
  if (needToRefreshHeadlineNavigator) {
    refreshHeadlineNavigator();
  }
}

// チャットログを最下部まで ----------------------------------------
function scrollBottom(tabId){
  const tab = document.getElementById('chat-logs-tab'+tabId);
  tab.scrollTop = tab.scrollHeight;
  document.querySelector('#chat-tab'+tabId+' > .notice-unread').dataset.unread = 0;
  document.querySelector('#tablist-tab'+tabId).dataset.unread = 0;
  
  oldLogHide(tabId)
}

// ログのスクロール位置を確認 ----------------------------------------
function scrollCheck(tabId){
  if(window.matchMedia('(max-width:600px)').matches && tabId != mainTab){
    return 0;
  }
  if(!document.getElementById('chat-tab'+tabId)){ return 0; }
  if(document.getElementById('chat-tab'+tabId).classList.contains('view')){
    const obj = document.getElementById('chat-logs-tab'+tabId);
    const bottom = obj.scrollHeight - obj.clientHeight;
    if (bottom - 50 <= obj.scrollTop) {
      return 1;
    }
  }
}
// ログを最下部／最上部にスクロールしたか ----------------------------------------
function bottomCheck(tabId,obj) {
  const scrollHeight = obj.scrollHeight;
  const scrollTop = obj.scrollTop;
  const scrollPosition = obj.offsetHeight + scrollTop;
  //最下部までスクロールしたら未読通知を消す
  if (scrollHeight - scrollPosition <= 10) {
    document.querySelector('#chat-tab'+tabId+' > .notice-unread').dataset.unread = 0;
    document.querySelector('#tablist-tab'+tabId).dataset.unread = 0;
  }
  //最上部までスクロールしたら古いログを表示
  else if(scrollTop < 1){
    let needToRefreshHeadlineNavigator = false;
    for (let i = 0; i < 20; i++) {
      const insert = oldLogs[tabId].pop();
      if(!insert) break;
      obj.prepend(insert);
      needToRefreshHeadlineNavigator |= insert.querySelector('h1, h2, h3, h4, h5, h6') != null;
    }
    obj.scrollTop = obj.scrollHeight - scrollHeight;
    if (needToRefreshHeadlineNavigator) {
      refreshHeadlineNavigator();
    }
  }
}


// ミュートボタン ----------------------------------------
let muteOn = 0;
function muteToggle(){
  const elm = document.querySelectorAll('.mute-button');
  if(muteOn){
    elm.forEach(function(obj) { obj.classList.remove('mute-on'); });
    bgmMute(false);
    muteOn = 0;
  }
  else {
    elm.forEach(function(obj) { obj.classList.add('mute-on'); });
    bgmMute(true);
    muteOn = 1;
  }
}


// 背景濃度 ----------------------------------------
const optionBGOpacity = document.getElementById('option-bg-opacity');
optionBGOpacity.oninput = function (){
  document.documentElement.style.setProperty('--bg-opacity', optionBGOpacity.value+'%');
  document.getElementById('option-bg-opacity-view').innerHTML = Math.round(optionBGOpacity.value);
};

// ボックス透過率 ----------------------------------------
const optionBoxOpacity = document.getElementById('option-box-opacity');
optionBoxOpacity.oninput = function (){
  document.documentElement.style.setProperty('--box-bg-opacity', optionBoxOpacity.value);
  document.getElementById('option-box-opacity-view').innerHTML = Math.round(optionBoxOpacity.value * 100);
};

// フォントサイズ ----------------------------------------
function fontSizeChange(obj){
  const tab = obj.closest('.tab-group');
  const num = tab.dataset.group;
  tab.style.setProperty('--log-fontsize', obj.value+'%');
  roomConfig.fontSize[num] = obj.value;
  tab.querySelector('.option i').dataset.value = obj.value;
  saveRoomConfig();
}

// フォント設定セット ----------------------------------------
function configFontSet(){
  if     (config.fontLightness <  50){ config.fontLightness =  50 }
  else if(config.fontLightness > 100){ config.fontLightness = 100 }
  fontLightnessSet();
  document.getElementById('option-font-lightness').value = config.fontLightness;

  fontShadowSet();
  document.getElementById('option-font-shadow').checked = config.fontShadow ? true : false;

  if(config.fontFamily) {
    fontFamilySet();
    document.getElementById('option-font-family-jp').value = config.fontFamily;
  }
  if(config.fontFamilyMin) {
    fontFamilyMinSet();
    document.getElementById('option-font-family-min').value = config.fontFamilyMin;
  }
}
// フォント明暗 ----------------------------------------
document.getElementById('option-font-lightness').addEventListener("input",(e) => {
  config.fontLightness = e.target.value;
  fontLightnessSet();
  saveCommonConfig();
});

function fontLightnessSet() {
  console.log('fontLightnessSet():',config.fontLightness);
  document.documentElement.style.setProperty('--logs-font-color-lightness', config.fontLightness+'%');
  document.getElementById('option-font-lightness-view').innerHTML = config.fontLightness;
}

// フォント縁取り ----------------------------------------
document.getElementById('option-font-shadow').addEventListener("change",(e) => {
  config.fontShadow = e.target.checked ? 1 : 0;
  fontShadowSet();
  saveCommonConfig();
});

function fontShadowSet() {
  console.log('fontShadowSet():',config.fontShadow);
  document.body.classList.toggle('no-text-shadow', !config.fontShadow)
}

// フォントファミリー ----------------------------------------
document.getElementById('option-font-family-jp').oninput = function (e){
  config.fontFamily = e.target.value;
  fontFamilySet();
  saveCommonConfig();
};
function fontFamilySet() {
  document.documentElement.style.setProperty('--logs-font-family-jp', config.fontFamily);
}

document.getElementById('option-font-family-min').oninput = function (e){
  config.fontFamilyMin = e.target.value;
  fontFamilyMinSet();
  saveCommonConfig();
};
function fontFamilyMinSet() {
  document.documentElement.style.setProperty('--logs-font-family-min', config.fontFamilyMin);
}
// フォーム・パレット設定 ----------------------------------------
document.getElementById('option-palette-destinate').oninput = function (e){
  config.paletteDestinate = e.target.value;
  saveCommonConfig();
  document.querySelector(`#sheet-area`).classList.toggle('destinate-main', config.paletteDestinate === 'main');
}
document.getElementById('option-subform-full-behavior').oninput = function (e){
  config.subFormBehavior["full"] = e.target.value;
  saveCommonConfig();
}
document.getElementById('option-subform-dice-behavior').oninput = function (e){
  config.subFormBehavior["dice"] = e.target.value;
  saveCommonConfig();
}
document.getElementById('option-subform-name-behavior').oninput = function (e){
  config.subFormBehavior["name"] = e.target.value;
  saveCommonConfig();
}
document.getElementById('option-subform-off-behavior').oninput = function (e){
  config.subFormBehavior["off"] = e.target.value;
  saveCommonConfig();
}
function configFormSet(){
  document.getElementById('option-palette-destinate').value = config.paletteDestinate;
  document.querySelector(`#sheet-area`).classList.toggle('destinate-main', config.paletteDestinate === 'main');
  Object.keys(config.subFormBehavior).forEach(key => {
    document.getElementById('option-subform-'+key+'-behavior').value = config.subFormBehavior[key];
  });
}

// レイアウト変更 ----------------------------------------
function layoutChange(){
  config.layoutSheet  = document.getElementById('window-layout-sheet').value;
  config.layoutSide   = document.getElementById('window-layout-sidebar').value;
  const base      = document.getElementById('base');
  const sidebar   = document.getElementById('sidebar');
  const sheet     = document.getElementById('sheet-area');
  const topicEdit = document.getElementById('edit-topic');
  if(config.layoutSheet === 'R'){
    sheet.classList.remove('left');
    if(config.layoutSide === 'right-top'){
      base.style.gridTemplateColumns = '1fr max-content max-content';
      base.style.gridTemplateAreas   = `
        " menu  menu sheet"
        "topic  side sheet"
        " chat  side sheet"
        " form  form  form"
        " foot  foot  foot"`;
    }
    else if(config.layoutSide === 'right-bottom'){
      base.style.gridTemplateColumns = '1fr max-content max-content';
      base.style.gridTemplateAreas   = `
        " menu  menu sheet"
        " chat  side sheet"
        "topic  side sheet"
        " form  form  form"
        " foot  foot  foot"`;
    }
    else if(config.layoutSide === 'left-top'){
      base.style.gridTemplateColumns = 'max-content 1fr max-content';
      base.style.gridTemplateAreas   = `
        " menu  menu sheet"
        " side topic sheet"
        " side  chat sheet"
        " form  form  form"
        " foot  foot  foot"`;
    }
    else if(config.layoutSide === 'left-bottom'){
      base.style.gridTemplateColumns = 'max-content 1fr max-content';
      base.style.gridTemplateAreas   = `
        " menu  menu sheet"
        " side  chat sheet"
        " side topic sheet"
        " form  form  form"
        " foot  foot  foot"`;
    }
    else if(config.layoutSide === 'high'){
      base.style.gridTemplateColumns = '1fr max-content';
      base.style.gridTemplateAreas   = `
        " menu  sheet"
        " side  sheet"
        "topic  sheet"
        " chat  sheet"
        " form   form"
        " foot   foot"`;
    }
    else if(config.layoutSide === 'shallow'){
      base.style.gridTemplateColumns = '1fr max-content';
      base.style.gridTemplateAreas   = `
        " menu  sheet"
        " chat  sheet"
        "topic  sheet"
        " side   side"
        " form   form"
        " foot   foot"`;
    }
    else if(config.layoutSide === 'deep'){
      base.style.gridTemplateColumns = '1fr max-content';
      base.style.gridTemplateAreas   = `
        " menu  sheet"
        " chat  sheet"
        "topic  sheet"
        " form   form"
        " side   side"
        " foot   foot"`;
    }
  }
  else if(config.layoutSheet === 'L'){
    sheet.classList.add('left');
    if(config.layoutSide === 'right-top'){
      base.style.gridTemplateColumns = 'max-content 1fr max-content';
      base.style.gridTemplateAreas   = `
        "sheet  menu  menu"
        "sheet topic  side"
        "sheet  chat  side"
        " form  form  form"
        " foot  foot  foot"`;
    }
    else if(config.layoutSide === 'right-bottom'){
      base.style.gridTemplateColumns = 'max-content 1fr max-content';
      base.style.gridTemplateAreas   = `
        "sheet  menu  menu"
        "sheet  chat  side"
        "sheet topic  side"
        " form  form  form"
        " foot  foot  foot"`;
    }
    else if(config.layoutSide === 'left-top'){
      base.style.gridTemplateColumns = 'max-content max-content 1fr';
      base.style.gridTemplateAreas   = `
        "sheet  menu  menu"
        "sheet  side topic"
        "sheet  side  chat"
        " form  form  form"
        " foot  foot  foot"`;
      sheet.classList.add('left');
    }
    else if(config.layoutSide === 'left-bottom'){
      base.style.gridTemplateColumns = 'max-content max-content 1fr';
      base.style.gridTemplateAreas   = `
        "sheet  menu  menu"
        "sheet  side  chat"
        "sheet  side topic"
        " form  form  form"
        " foot  foot  foot"`;
    }
    else if(config.layoutSide === 'high'){
      base.style.gridTemplateColumns = 'max-content 1fr';
      base.style.gridTemplateAreas   = `
        "sheet   menu"
        "sheet   side"
        "sheet  topic"
        "sheet   chat"
        " form   form"
        " foot   foot"`;
      }
    else if(config.layoutSide === 'shallow'){
      base.style.gridTemplateColumns = 'max-content 1fr';
      base.style.gridTemplateAreas   = `
        "sheet   menu"
        "sheet   chat"
        "sheet  topic"
        " side   side"
        " form   form"
        " foot   foot"`;
    }
    else if(config.layoutSide === 'deep'){
      base.style.gridTemplateColumns = 'max-content 1fr';
      base.style.gridTemplateAreas   = `
        "sheet   menu"
        "sheet   chat"
        "sheet  topic"
        " form   form"
        " side   side"
        " foot   foot"`;
    }
  }
  
  if(config.layoutSide.match(/top/)){
    base.style.gridTemplateRows = 'max-content max-content 1fr max-content max-content';
    topicEdit.style.top = '5em';
    topicEdit.style.bottom = 'auto';
    sidebar.dataset.layout = "";
  }
  else if(config.layoutSide.match(/bottom/)){
    base.style.gridTemplateRows = 'max-content 1fr max-content max-content max-content';
    topicEdit.style.top = 'auto';
    topicEdit.style.bottom = '12em';
    sidebar.dataset.layout = "bottom";
  }
  else if(config.layoutSide.match(/high/)){
    base.style.gridTemplateRows = 'max-content max-content max-content 1fr max-content max-content';
    topicEdit.style.top = '5em';
    topicEdit.style.bottom = 'auto';
    sidebar.dataset.layout = "row";
  }
  else if(config.layoutSide.match(/shallow|deep/)){
    base.style.gridTemplateRows = 'max-content 1fr max-content max-content max-content max-content';
    topicEdit.style.top = 'auto';
    topicEdit.style.bottom = '12em';
    sidebar.dataset.layout = "row";
  }
  
  saveCommonConfig()
}
function configLayoutSet(){
  document.getElementById('window-layout-sidebar').value = config.layoutSide;
  document.getElementById('window-layout-sheet').value   = config.layoutSheet;
  layoutChange();
  document.getElementById('layout-tab-bar').value = config.layoutTabBar;
  layoutTabBarChange();
}

// レイアウト変更：チャットタブバー ----------------------------------------
function layoutTabBarChange(){
  config.layoutTabBar = document.getElementById('layout-tab-bar').value;
  document.getElementById('chat-area').dataset.layoutTabBar = config.layoutTabBar;
  saveCommonConfig();
}

// サイドバー開閉 ----------------------------------------
function sidebarToggle(){
  document.getElementById('sidebar').classList.toggle('close');
}
// ボックス開閉 ----------------------------------------
function boxOpen(id,details){
  const boxObj = document.getElementById(id);
  if(details){
    const detailsObj = document.getElementById(details);
    if(boxObj.classList.contains('open') && detailsObj.open){
      boxObj.classList.remove('open');
    }
    else {
      document.querySelectorAll(`#${id} details`).forEach(obj => { obj.open = false; });
      document.getElementById(details).open = true;
      if (!boxObj.classList.contains('open')) {
        boxObj.dispatchEvent(new Event('opening'));
      }
      boxObj.classList.add('open');
    }
  }
  else {
    if (!boxObj.classList.contains('open')) {
      boxObj.dispatchEvent(new Event('opening'));
    }
    boxObj.classList.toggle('open');
  }
}
function boxClose(id){
  document.getElementById(id).classList.remove('open');
}
// 発言編集を開く ----------------------------------------
function rewriteOpen(num){
  boxOpen('rewrite-form');
  const obj = document.getElementById('rewrite-comm');
  obj.dataset.commPre = `/rewrite:${num} `;
  let setValue = rawLogs[num]
    .replace(/<br>/g, '\n')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
  obj.value = setValue;
  obj.focus();

  {
    const sourceMessageNode = document.getElementById(`line-${num}-comm`);

    if (sourceMessageNode != null) {
      const rewriteForm = document.getElementById('rewrite-form');
      const tabGroupNode = sourceMessageNode.closest('.tab-group');
      const isMain = tabGroupNode.classList.contains('main');

      const rect = sourceMessageNode.getBoundingClientRect();

      const x = isMain ? rect.left : rect.right - rewriteForm.getBoundingClientRect().width;
      const y = Math.min(rect.bottom + 15, tabGroupNode.getBoundingClientRect().bottom);

      const m = rewriteForm.style.inset.match(/^[\d.]+px\s+(\S+)\s+(\S+)\s+[\d.]+px$/);

      if (m != null) {
        rewriteForm.style.inset = `${y}px ${m[1]} ${m[2]} ${x}px`;
      } else {
        rewriteForm.style.left = `${x}px`;
        rewriteForm.style.right = 'auto';
        rewriteForm.style.top = `${y}px`;
        rewriteForm.style.bottom = 'auto';
      }
    }
  }

  obj.focus();
}
function rewriteNameOpen(num,name){
  boxOpen('rewrite-name-form');
  const select = document.getElementById('rewrite-name');
  select.dataset.num = num;
  select.innerHTML = document.getElementById('form-name').innerHTML;
  select.querySelectorAll('option').forEach(obj => {
    if(name == obj.innerHTML){ select.value = obj.value; return }
  })
}
// トピックを開く ----------------------------------------
function topicOpen(){
  boxOpen('edit-topic');
  let topicValue = rawTopic;
  topicValue = topicValue.replace(/<br>/g, '\n');
  topicValue = topicValue.replace(/&lt;/g, '<');
  topicValue = topicValue.replace(/&gt;/g, '>');
  document.getElementById('edit-topic-value').value = topicValue;
}
// 名前欄 ----------------------------------------
// 一括編集を開く
function npcOpen(){
  boxOpen('edit-npc');
  let npcValue = '';
  for(let i in nameList){
    if (i == 0) continue;
    npcValue += nameList[i]['name']+(nameList[i]['color']?nameList[i]['color']:'')+"\n";
  }
  document.getElementById('edit-npc-value').value = npcValue;
}
// 保存
function npcSave(){
  console.log('npcSave()');
  const lines = document.getElementById('edit-npc-value').value.split(/\n/g);
  let newList = [
    { 'name': nameList[0]['name'], 'color': nameList[0]['color'] }
  ];
  let num = 1;
  for(let i=0; i<lines.length; i++){
    let color = randomColor();
    if(!lines[i]){ continue }
    const name = lines[i].replace(/[#＃]([0-9a-zA-Z]{6})$/, () => { color = '#'+RegExp.$1; return '' });
    newList[num] = {};
    newList[num]['name'] = name;
    newList[num]['color'] = color;
    num++;
  }
  roomConfig.name = newList;
  nameList = roomConfig.name;
  npcBoxSet();
  saveRoomConfig();
}
// 追加
function npcAdd(){
  console.log('npcAdd()');
  nameList.push({ 'name': '', 'color': randomColor() });
  document.getElementById('main-name1').value = '';
  npcBoxSet();
  saveRoomConfig();
  document.getElementById('main-name1').focus();
}
// 削除
function npcDel(){
  console.log('npcDel()');
  if(nameList.length <= 1){ console.log('名前欄:下限'); return false }
  let del = nameList.pop();
  npcBoxSet();
  saveRoomConfig();
}
// ランダムカラー
function randomColor(){
  return colorPaletteRandom[  Math.floor( Math.random() * colorPaletteRandom.length )  ];
}
// セレクトボックスにセット
function npcBoxSet(){
  console.log('npcBoxSet()');
  const select = document.getElementById('form-name');
  const nowSelectName = document.getElementById('main-name1').value;
  let nowSelectValue = 0;
  while (0 < select.childNodes.length) {
    select.removeChild(select.childNodes[0]);
  }
  let n = 0;
  for(let i in nameList){
    if(!nameList[i]){ continue; }
    let op = document.createElement("option");
    op.text = nameList[i]['name'] == '' ? '(empty)': nameList[i]['name'];
    op.value = i;
    op.style.color = nameList[i]['color'];
    select.appendChild(op);
    if(nowSelectName === nameList[i]['name']) nowSelectValue = i;
    n++;
  }
  select.value = nowSelectValue;
  nameChange(nowSelectValue);
  
  for (let key in tabList) {
    const obj = document.getElementById(`form-name-tab${key}`);
    const selected = obj.value || 0;
    obj.innerHTML = document.getElementById(`form-name`).innerHTML;
    obj.value = selected;
  }

  //高さ
  if(window.matchMedia('(max-width:600px)').matches){ select.size = 1; }
  else { select.size = (n < 2) ? 2 : (n > 8) ? 8 : n; }
}
// 名前変更
  //書き換え
document.getElementById('main-name1').addEventListener("change",function(e){ 
  const num = document.getElementById('form-name').value;
  if(num == 0){ //入室名は変更しない
    document.getElementById('main-name1').value = nameList[num]['name'];
    return;
  }
  else { 
    nameList[num]['name'] = document.getElementById('main-name1').value;
    npcBoxSet();
    saveRoomConfig();
  }
});
  //選択
document.getElementById('form-name').addEventListener("change",function(e){ 
  nameChange(e.target.value);
});
function nameChange(num){
  console.log('nameChange()')
  if(num == 0){ document.getElementById('main-name1').readOnly = true; }
  else        { document.getElementById('main-name1').readOnly = false; }
  document.getElementById('main-name1').value       = nameList[num]['name'];
  document.getElementById('main-name1').style.color = nameList[num]['color'];
  document.getElementById('form-color').value       = nameList[num]['color'];
  pickr['form-color'].setColor(nameList[num]['color']);

  checkButtonMainVisibleToggle();

  {
    const pictureUnitSelector = document.querySelector('#main-form .comm-config-area .picture-area .unit-select-area select');
    const targetOption = pictureUnitSelector.querySelector(`option[data-unit-name="${nameList[num]['name']}"]`);
    if (targetOption != null) {
      pictureUnitSelector.value = targetOption.getAttribute('value');
    } else {
      pictureUnitSelector.selectedIndex = 0;
    }
    pictureUnitSelector.dispatchEvent(new Event('change'));
  }

  roomConfig.selectedName[0] = num||0;
  saveRoomConfig();
}

function nameChangeSub(tabNum){
  console.log(`nameChangeSub(${tabNum})`)
  const obj = document.getElementById(`form-name-tab${tabNum}`);
  obj.style.color = nameList[ obj.value||0 ].color;
  roomConfig.selectedName[tabNum||0] = obj.value||0;
  saveRoomConfig();
}

function checkButtonMainVisibleToggle(){
  const nameNum = document.getElementById('form-name').value || 0;
  const name = nameList[nameNum]['name'];
  document.querySelector('#main-form .check-buttons').style.visibility = unitList[name] ? 'visible' : 'hidden';
  if (unitList[name] != null) {
    document.querySelector('#main-form .check-buttons button span').dataset.unitName = name;
  }
  document.querySelector('#main-form .check-buttons button').classList.toggle('checked', unitList[name] && unitList[name]['check'])
}
// 色変更 ----------------------------------------
const colorPalette = [];
const colorCodeToName = {};
const colorPaletteRandom = [];
document.querySelectorAll('#color-list > option').forEach(obj=>{
  colorPalette.push(obj.value);
  colorCodeToName[obj.value.toUpperCase()] = obj.text;
  const brightness = 
      (parseInt(obj.value.substr(1, 2), 16) * 0.299) + // Red
      (parseInt(obj.value.substr(3, 2), 16) * 0.587) + // Green 
      (parseInt(obj.value.substr(5, 2), 16) * 0.114)   // Blue
  if(brightness > 70){ colorPaletteRandom.push(obj.value); }
});
let pickr = {};
document.querySelectorAll('.color-pickr').forEach(obj => {
  const target = obj.dataset.pickr;
  pickr[target] = Pickr.create({
    el: obj,
    theme: 'classic',
    comparison: false,
    swatches: colorPalette,
    default: '#ffffff',
    components: {
      preview: true,
      hue: true,
      interaction: {
        cancel: true,
        save: true,
      },
    },
    i18n: {
      'btn:save': '閉じる',
      'btn:cancel': 'キャンセル',
    }
  })
  .on('show',color => {
    pickrColorNameSet(color.toHEXA().toString().toUpperCase());
  })
  .on('change',color => {
    console.log('pickr:change',target)
    if(target == 'form-color'){ nameColorChange( color.toHEXA().toString() ); }
    document.getElementById(target).value = color.toHEXA().toString();
    pickrColorNameSet(color.toHEXA().toString().toUpperCase());
  })
  .on('cancel',instance => {
    console.log('pickr:cancel',target)
    if(target == 'form-color'){ nameColorChange( instance.getSelectedColor().toHEXA().toString() ); }
    pickrColorNameSet(instance.getSelectedColor().toHEXA().toString().toUpperCase());
    instance.hide();
  })
  .on('save',instance => {
    console.log('pickr:save',target)
    pickr[target].hide();
  })
  .on('hide',instance => {
    console.log('pickr:hide',target)
    instance.applyColor();
    saveRoomConfig();
  })
});
function pickrColorNameSet(colorCode){
  let obj = document.querySelector('.pcr-app.visible .pcr-interaction .color-name');
  if(!obj){
    obj = document.createElement('span');
    obj.classList.add('color-name');
    const parent = document.querySelector('.pcr-app.visible .pcr-interaction');
    if(parent) parent.append(obj);
  }
  obj.innerHTML = colorCodeToName[colorCode];
}

document.getElementById('form-color').addEventListener('change', (e) => {
  pickr['form-color'].setColor(e.target.value);
  saveRoomConfig();
});
function nameColorChange(color){
  console.log(`nameColorChange(${color})`)
  const num = document.getElementById('form-name').value;
  nameList[num]['color'] = color;
  document.querySelector(`#form-name option[value="${num}"]`).style.color = color;
  document.getElementById('main-name1').style.color = color;
}
document.getElementById('in-color').addEventListener('change', (e) => {
  pickr['in-color'].setColor(e.target.value);
});
document.getElementById('new-unit-color-value').addEventListener('change', (e) => {
  pickr['new-unit-color-value'].setColor(e.target.value);
});
// 送信先選択フォーム ----------------------------------------
function addressUpdate(){
  console.log('addressUpdate()')
  const select = document.getElementById('form-address');
  const nowSelect = select.options[select.selectedIndex].value;
  while (0 < select.childNodes.length) {
    select.removeChild(select.childNodes[0]);
  }
  let op0 = document.createElement("option");
  op0.value = '';  op0.text = '全員';
  select.appendChild(op0);
  let op1 = document.createElement("option");
  op1.value = userId;  op1.text = '自分';
  select.appendChild(op1);
  
  const memberListView = document.getElementById('member-list-view');
  memberListView.innerHTML = '';
  
  let num = 0;
  for(let i in memberList){
    const now = Math.floor(Date.now() / 1000);
    if(!memberList[i]['name']){ continue; }
    if(!memberList[i]['date']){ continue; }
    if(now - memberList[i]['date'] > 60*60){ continue; }
    if(i !== userId){
      let op = document.createElement("option");
      op.value = i;
      op.text = memberList[i]['name'];
      select.appendChild(op);
    }
    
    memberListView.innerHTML += (
        (now - memberList[i]['date'] > 30*60) ? '<div class="mem-signal red">'
      : (now - memberList[i]['date'] > 10*60) ? '<div class="mem-signal yellow">'
      : '<div class="mem-signal green">'
      ) + memberList[i]['name']+'</div>';
    num++;
  }
  select.value = nowSelect;

  for (let key in tabList) {
    const obj = document.getElementById(`form-address-tab${key}`);
    const selected = obj.value || '';
    obj.innerHTML = document.getElementById(`form-address`).innerHTML;
    obj.value = selected;
  }
  
  document.getElementById('member-num').innerHTML = num+'人';
}
document.querySelectorAll("#form-address, #secret-openlater").forEach(obj => {
  obj.addEventListener('change', () =>{ changeAddress(0); });
});
function changeAddress(tabNum){
  console.log(`changeAddress(${tabNum})`)
  const obj =  document.querySelector(`${tabNum ? '#chat-tab'+tabNum : '#main-form'} > .input-form`);
  const address = obj.querySelector('.address-area select').value;
  const checkboxOpenLater = obj.querySelector('.address-area input[type="checkbox"]');
  const logopen = checkboxOpenLater.checked;
  
  if(address){
    obj.classList.add('secret');
    checkboxOpenLater.removeAttribute('disabled');
  }
  else{
    obj.classList.remove('secret');
    checkboxOpenLater.setAttribute('disabled', '');
  }
  
  if(logopen){ obj.classList.add('openlater'); }
  else    { obj.classList.remove('openlater'); }
  
  roomConfig.selectedAddress[tabNum||0]  = address;
  roomConfig.checkedOpenLater[tabNum||0] = logopen;
  saveRoomConfig();
}

// メインフォームのダイス追加 ----------------------------------------
function diceAdd(area,re){
  let n = 0;
  while (document.getElementById('dice-button-'+area+'-'+n)){
    n++;
  }
  if(!diceForms[area]){ diceForms[area] = []; }
  if(!diceForms[area][n]){ diceForms[area][n] = {'type':'dice','value':''}; }
  let newOutline = document.createElement('div');
  newOutline.classList.add('outline');
  let newDice = document.createElement('div');
  newDice.classList.add('dice-button');
  newDice.innerHTML = `<textarea class="form-comm" id="dice-button-${area}-${n}" data-lock="${diceForms[area][n]['type']||'dice'}" data-area="${area}" data-num="${n}" rows="1" onchange="diceButtonOnChange(this);">${diceForms[area][n]['value']||''}</textarea><i onclick="lockTypeChange(${area},${n});"></i><button data-id="dice-button-${area}-${n}"></button></div>`;
  newOutline.appendChild(newDice);
  const formDice = document.querySelector("#main-form #form-dice-"+area);
  if (formDice != null) {
    formDice.appendChild(newOutline);
  }
  
  if(toHalfWidth(diceForms[area][n]['value']).match(/^\/\/(.*?)[=＝](.*)$/)){
    const varName = RegExp.$1.toLowerCase();
    const varText = RegExp.$2;
    diceParams[varName] = varText;
  }
  const diceButton = document.getElementById('dice-button-'+area+'-'+n);
  if (diceButton != null) {
    autosize(diceButton);
  }
  saveRoomConfig();
}
function diceDel(area){
  const mainDiceArea = document.querySelector("#main-form #form-dice-"+area);
  const target = mainDiceArea.lastElementChild;
  if(mainDiceArea.childElementCount <= 4) return;
  mainDiceArea.removeChild(target);
  roomConfig.diceForms[area].pop();
  saveRoomConfig();
}
function diceScale(area, value){
  if     (value === 'shrink'){ diceColumn[area] = diceColumn[area] >= 5 ? 5 : diceColumn[area]+1; }
  else if(value === 'expand'){ diceColumn[area] = diceColumn[area] <= 1 ? 1 : diceColumn[area]-1; }
  else if(Number.isNaN(value)){ diceColumn[area] = value ? value : 1; }
  autosizeUpdate(document.querySelectorAll('#main-form .dice-button textarea'));
  saveRoomConfig();
}
//
function lockTypeChange(area,num){
  const obj = document.getElementById('dice-button-'+area+'-'+num);
  let type = obj.dataset.lock;
  if     (type === 'full'){ type = 'dice'; }
  else if(type === 'dice'){ type = 'name'; }
  else if(type === 'name'){ type = 'off';  }
  else if(type === 'off' ){ type = 'memo'; }
  else                    { type = 'full'; }
  obj.dataset.lock = type;
  roomConfig.diceForms[area][num]['type'] = type;
  saveRoomConfig();
}
//
function diceButtonOnChange(obj){
  diceForms[obj.dataset.area][obj.dataset.num]['value'] = obj.value;
  if(toHalfWidth(obj.value).match(/^\/\/(.*?)[=＝](.*)$/)){
    const varName = RegExp.$1.toLowerCase();
    const varText = RegExp.$2;
    diceParams[varName] = varText;
  }
  saveRoomConfig();
  diceTriggerPaletteUpdate();
}
function diceTriggerPaletteUpdate(){
  diceParams = {};
  for(let area in [0,1]){
    for(let num in diceForms[area]){
      try {
        if(toHalfWidth(diceForms[area][num]['value']).match(/^\/\/(.*?)[=＝](.*)$/)){
          const varName = RegExp.$1.toLowerCase();
          const varText = RegExp.$2;
          diceParams[varName] = varText;
        }
      } catch (e) {}
    }
  }
  document.querySelectorAll(` .chat-palette.lines span:not(.param)`).forEach(line => {
    let text = line.innerHTML.replace(/<i class="dice-param">(.+?)<\/i>/gi, '$1');
    Object.keys(diceParams).forEach(key => {
      const reg = new RegExp('([{｛]' + key + '[｝}])', 'gi');
      text = text.replace(reg, `<i class="dice-param">$1</i>`);
    });
    line.innerHTML = text;
  });
}

// リモコン追加 ----------------------------------------
function unitRemoconAdd(unitName,status,value){
  const unitId = unitList[unitName]['id'];
  const unitNameEscaped = unitName.replace(/'/g, "&#x27;").replace(/"/g, '&quot;');
  let i = 0;
  while (document.getElementById(`edit-stt-${unitId}-${i}-name`)) {
    i++;
  }
  if(!unitList[unitName]['sttnames']){ unitList[unitName]['sttnames'] = []; }
  const nameInputId = `edit-stt-${unitId}-${i}-name`;
  const secretInputId = `edit-stt-${unitId}-${i}-visibility`;
  document.querySelector(`#sheet-unit-${unitId} .status-remocon-list`).insertAdjacentHTML('beforeend',`
    <li class="dice-button">
      <span class="status-visibility">
        <select id="${secretInputId}" class="status-visibility-toggle" aria-label="表示状態" title="表示状態">
          <option value="public">表示</option>
          <option value="secret">秘匿</option>
          <option value="unknown">不明</option>
        </select>
      </span>
      <input id="${nameInputId}" class="status-name-input" value="${status||unitList[unitName]['sttnames'][i]||''}" placeholder="ラベル">
      <span class="label">
        <span class="status-label-text"></span>
        <span class="status-values" aria-live="polite">-</span>
      </span>
      <textarea class="form-comm" name="stt-${i}" id="edit-stt-${unitId}-${i}-value" data-comm-status="${i}" data-palette-target='${unitNameEscaped}' rows="1" placeholder="値">${value||''}</textarea>
      <button onclick="formSubmit('edit-stt-${unitId}-${i}-value','${unitNameEscaped}');"></button>
    </li>`);

  const nameInput = document.getElementById(nameInputId);
  const container = nameInput.closest('.dice-button');
  const secretInput = document.getElementById(secretInputId);
  const labelTextNode = container.querySelector('.status-label-text');
  const statusValuesNode = container.querySelector('.status-values');
  if (container) {
    container.dataset.visibility = 'public';
  }
  if (statusValuesNode) {
    statusValuesNode.textContent = '-';
  }
  let lastSanitizedName = '';
  nameInput.addEventListener(
      'input',
      event => {
        /** @var {HTMLInputElement} */
        const input = event.target;
        const container = input.closest('.dice-button');
        const statusName = input.value?.trim() ?? '';
        const sanitizedStatusName = statusName
            .replace(/>/g, '＞')
            .replace(/</g, '＜')
            .replace(/#/g, '＃');
        lastSanitizedName = sanitizedStatusName;

        if (statusName.endsWith('HP')) {
          container.dataset.kind = 'HP';
        } else if (statusName.endsWith('MP')) {
          container.dataset.kind = 'MP';
        } else {
          delete container.dataset.kind;
        }

        container.dataset.stt = sanitizedStatusName || '';
        container.dataset.visibility = secretInput ? normalizeStatusVisibility(secretInput.value) : 'public';
        if (labelTextNode) {
          labelTextNode.textContent = statusName;
        }
      }
  );
  nameInput.dispatchEvent(new Event('input'));

  {
    const mappedSecret = unitList[unitName]['statusSecret'] || {};
    if (secretInput && lastSanitizedName) {
      const visibility = normalizeStatusVisibility(mappedSecret[lastSanitizedName]);
      secretInput.value = visibility;
      if (container) {
        container.dataset.visibility = visibility;
      }
    }
  }

  if (secretInput) {
    secretInput.addEventListener(
        'change',
        event => {
          if (!event.isTrusted) {
            return;
          }
          const select = event.target;
          const parent = select.closest('.dice-button');
          if (parent) {
            parent.dataset.visibility = normalizeStatusVisibility(select.value);
          }
          unitStatusNameUpdate(unitName);
          statusUpdate([unitName]);
          unitStatusSecretSubmit(unitName);
        }
    );
  }

  if (typeof updateStatusRemoconValue === 'function' && lastSanitizedName) {
    const currentValue = unitList[unitName]['status'] ? unitList[unitName]['status'][lastSanitizedName] : '';
    updateStatusRemoconValue(unitName, lastSanitizedName, currentValue ?? '');
  }
}
function unitRemoconDel(unitName){
  const unitId = unitList[unitName]['id'];
  const target = document.querySelector(`#sheet-unit-${unitId} .status-remocon-list`);
  target.removeChild(target.lastElementChild);
  unitStatusNameUpdate(unitName);
}
// ユニット追加タブ ----------------------------------------
document.getElementById("new-unit-urlload").addEventListener("input",function(e){ 
  document.getElementById("new-unit-stt-value").disabled = (e.target.checked) ? true : false;
  updateNewUnitSwordCountAvailability();
});
document.getElementById("new-unit-monster").addEventListener("input",function(){
  updateNewUnitSwordCountAvailability();
});
function setupNewUnitFormForSystem(){
  const isDx3 = isDx3System();
  const isSw2 = gameSystem === 'sw2';

  const roundChecksLabel = document.getElementById('new-unit-round-checks-label');
  const roundChecksRow = document.getElementById('new-unit-round-checks-row');
  if (roundChecksLabel) { roundChecksLabel.hidden = !isDx3; }
  if (roundChecksRow) { roundChecksRow.hidden = !isDx3; }

  const monsterLabel = document.getElementById('new-unit-monster-label');
  if (monsterLabel) {
    monsterLabel.textContent = isDx3 ? 'エネミーとして追加する' : '魔物として追加する';
  }

  const swordRow = document.getElementById('new-unit-sword-row');
  if (swordRow) {
    swordRow.hidden = !isSw2;
  }
}
function updateNewUnitSwordCountAvailability(){
  const swordInput = document.getElementById('new-unit-sword-count');
  if (!swordInput) { return; }
  const isSw2 = gameSystem === 'sw2';
  const urlLoad = document.getElementById('new-unit-urlload').checked;
  const isMonster = document.getElementById('new-unit-monster').checked;
  const enabled = isSw2 && urlLoad && isMonster;
  swordInput.disabled = !enabled;
  if (!enabled) {
    swordInput.value = '0';
  }
}
setupNewUnitFormForSystem();
updateNewUnitSwordCountAvailability();

// ユニット追加 ----------------------------------------
let unitIdToName = {};
function setUnitLink(unitName) {
  const unit = unitList[unitName];
  if (unit == null) {
    return;
  }

  const unitId = unitList[unitName]['id'];
  const unitLinkedUrl = unitList[unitName]['url'];
  if (unitId == null || unitId === '' || unitLinkedUrl == null || unitLinkedUrl === '') {
    return;
  }

  const linkContainerNode = document.getElementById(`stt-url-${unitId}`);
  if (linkContainerNode == null) {
    return;
  }

  if (linkContainerNode.querySelector('a') == null) {
    const linkNode = document.createElement('a');
    linkNode.setAttribute('href', unitLinkedUrl);
    linkNode.setAttribute('target', '_blank');

    linkContainerNode.append(linkNode);
  }

  fetch('lib/php/get_image_url.php?sheet=' + encodeURI(unitLinkedUrl))
      .then(x => x.text())
      .then(result => {
        if (result == null || result === '' || !result.match(/^(https?:\/\/|data:)/)) {
          return;
        }

        document.querySelector(`#stt-unit-${unitId}`).setAttribute('data-image-url', result);
        const styleNode = document.createElement('style');
        styleNode.setAttribute('type', 'text/css');
        styleNode.textContent = `[id="stt-unit-${unitId}"]:before{ background-image: url(${result}); }`;
        document.querySelector('head').append(styleNode);

        {
          const defaultNode = updateDefaultPictureSettingsNode(unitId, result);
          if (defaultNode != null) {
            refreshUnitPictureSelector(unitId);
          }
        }

        document.querySelectorAll('.chat .logs dl > dt.picture:not(.resolved)').forEach(
            node => {
              const talkerName = node.parentNode.querySelector('dt[id$="-name"]').textContent.trim();

              if (talkerName === unitName) {
                resolveMessagePicture(node, null, unitName);
              }
            }
        );
      });
}

function unitAdd(unitName){
  const unitId = randomId(8);
  unitList[unitName]['id'] = unitId;
  unitIdToName[unitId] = unitName;
  let newUnit = document.createElement('dl');
  newUnit.setAttribute("id",'stt-unit-'+unitId);
  newUnit.dataset.name = unitName;
  newUnit.innerHTML = '<dt onclick="sheetSelect(\''+unitId+'\');sheetOpen();" class="chara-name" style="color:'+unitList[unitName]['color']+';">'+unitName+'</dt>';
  if(unitList[unitName]['status'] === undefined) { unitList[unitName]['status'] = {}; }
  if(unitList[unitName]['statusSecret'] === undefined) { unitList[unitName]['statusSecret'] = {}; }
  const details = document.createElement('dd');
  details.classList.add('details');
  details.innerHTML = `<ul class="details"><li id="stt-memo-${unitId}"><span class="material-symbols-outlined icon">description</span></li></ul>`;
  newUnit.appendChild(details);
  newUnit.innerHTML += `<dd id="stt-url-${unitId}"></dd>`;
  document.getElementById("status-body").appendChild(newUnit);

  setUnitLink(unitName);

  makeTooltip(
    document.getElementById(`stt-memo-${unitId}`),
    memoContainerElement => {
      if (memoContainerElement.dataset.memoTooltip !== undefined) {
        return memoContainerElement.dataset.memoTooltip;
      }
      return memoContainerElement.dataset.memo ?? '';
    }
  );

  const unitNameEscaped = unitName.replace(/'/g, "&#x27;").replace(/"/g, '&quot;');

  if (isDx3System()) {
    ensureDx3UnitData(unitName);
  }
  let paletteDefault = unitList[unitName]['palette'] || String.raw`チャットパレット入力例：
2d6+{冒険者}+{知力}
r18+{追加D} ダメージ！
### 変数
//冒険者=3
//ファイター=3
//知力=2
//筋力=3
//追加D={ファイター}+{筋力}

※ ###で囲むと折り畳み化
###

クリックで↓の入力欄にコピー
ダブルクリックで即送信`;

  let newSheet = document.createElement('div');
  newSheet.setAttribute("id",'sheet-unit-'+unitId);
  newSheet.classList.add('box','sheet');
  if(!sheetOpenCheck){ newSheet.classList.add('closed'); }
  if(selectedSheet !== unitId){ newSheet.classList.add('hidden'); }
  unitList[unitName]['memo'] = unitList[unitName]['memo'] || '';
  unitList[unitName]['memoVisibility'] = normalizeStatusVisibility(unitList[unitName]['memoVisibility'] || 'public');
  const memoVisibilityId = `edit-stt-${unitId}-memo-visibility`;
  const dx3Panels = isDx3System() ? `
        <div class="dx3-extensions-area">
          <div class="use-check-area">
            <h3>使用済みチェック</h3>
            <span class="add button" onclick="dx3RoundCheckAdd('${unitNameEscaped}')">＋</span>
            <span class="del button" onclick="dx3RoundCheckDel('${unitNameEscaped}')">－</span>
            <div class="dx3-round-check-display-controls" role="group" aria-label="使用済みチェック表示設定">
              <button type="button" class="dx3-round-check-display-mode-button" data-display-mode="show">表示</button>
              <button type="button" class="dx3-round-check-display-mode-button" data-display-mode="hide">非表示</button>
              <button type="button" class="dx3-round-check-display-mode-button" data-display-mode="hide-limit">上限非表示</button>
              <span class="elv-label">ELV適用</span>
            </div>
            <ul class="dx3-round-check-list"></ul>
          </div>
          <div class="buff-debuff-area">
            <h3>バフ・デバフ</h3>
            <div class="dx3-modifier-header">
              <span class="column">一次</span>
              <span class="column">永続</span>
              <button type="button" class="clear-temporary" onclick="dx3ClearTemporaryModifiers('${unitNameEscaped}')">リセット</button>
              <button type="button" class="clear-all" onclick="dx3ClearAllModifiers('${unitNameEscaped}')">全リセット</button>
            </div>
            <ul class="dx3-modifier-list"></ul>
          </div>
        </div>` : '';
  newSheet.innerHTML = `
      <h2 class="chara-name" style="color:${unitList[unitName]['color']}">${unitName}</h2>
      <div class="sheet-body">
        <div class="status-remocon-area">
          <h3>ステータスリモコン</h3>
          <label class="mode-switcher">
            <input type="checkbox" />
            簡易モード
          </label>
          <span class="add button" onclick="unitRemoconAdd('${unitNameEscaped}')">＋</span>
          <span class="del button" onclick="unitRemoconDel('${unitNameEscaped}')">－</span>
          <select>
          <option id="stt-calc-on-${unitId}">入力内容によって計算/部分更新する</option>
          <option>入力内容そのままで更新する</option>
          </select>
          <div class="status-visibility-bulk-controls" role="group" aria-label="表示状態を一括で変更">
            <span class="bulk-label">表示状態一括変更</span>
            <button type="button" class="status-visibility-bulk-button" data-visibility="public">すべて表示</button>
            <button type="button" class="status-visibility-bulk-button" data-visibility="secret">すべて秘匿</button>
            <button type="button" class="status-visibility-bulk-button" data-visibility="unknown">すべて不明</button>
          </div>
          <ul class="status-remocon-list"></ul>
          <ul class="status-remocon-others">
            <li class="dice-button memo">
              <span class="memo-visibility">
                <select id="${memoVisibilityId}" class="memo-visibility-toggle" aria-label="メモの表示状態" title="メモの表示状態">
                  <option value="public">表示</option>
                  <option value="secret">秘匿</option>
                  <option value="unknown">不明</option>
                </select>
              </span>
              <textarea class="form-comm" name="stt-memo" id="edit-stt-${unitId}-memo-value" data-comm-pre="@memo" data-palette-target='${unitNameEscaped}' rows="1" placeholder="メモ">${unitList[unitName]['memo'].replace(/<br>/g,"\n")}</textarea>
              <button onclick="formSubmit('edit-stt-${unitId}-memo-value','${unitNameEscaped}');"></button>
            </li>
            <li class="dice-button checks">
              <button onclick="unitCheckSubmit('${unitId}');">行動済</button>
            </li>
            <li class="dice-button delete"><button onclick="unitCommandSubmit('delete' ,'${unitId}');">削除</button></li>
          </ul>
        </div>
        ${dx3Panels}
        <div class="message-picture-area">
          <h3>発言者画像</h3>
          <span class="add button">＋</span>
          <span class="del button">－</span>
          <ul class="picture-list"></ul>
        </div>
        <div class="chat-palette-area">
          <h3>チャットパレット</h3>
          <div class="chat-palette-frame">
            <div      class="chat-palette lines" data-name='${unitNameEscaped}'></div>
            <textarea class="chat-palette texts">${paletteDefault}</textarea>
            <span class="edit button" onclick="paletteEditOpen('${unitId}')"></span>
            <span class="save button" onclick="paletteEditSave('${unitId}')"></span>
          </div>
          <div class="comm-area">
            <textarea id="chat-palette-comm-unit-${unitId}" class="form-comm autosize" rows="1" data-palette-target='${unitNameEscaped}'></textarea>
            <button onclick="formSubmit('chat-palette-comm-unit-${unitId}','${unitNameEscaped}');">送信</button>
          </div>
        </div>
      <div class="sheet-footer">
        <textarea id="memo-unit-${unitId}" class="autosize" placeholder="個人メモ" rows="2" onchange="sheetMemoSave(this,'${unitNameEscaped}');">${roomConfig.sheetMemo[unitName]||''}</textarea>
      </div>
      <span class="close button" onclick="sheetClose();">×</span>
    </div>`;

  {
    const quickModeCheckbox = newSheet.querySelector('.status-remocon-area .mode-switcher input[type="checkbox"]');

    quickModeCheckbox.addEventListener(
        'input',
        () => {
          const isSimpleMode = quickModeCheckbox.checked;
          quickModeCheckbox.closest('.status-remocon-area').classList.toggle('quick-mode', isSimpleMode);
        }
    );
  }

  {
    const bulkButtons = newSheet.querySelectorAll('.status-visibility-bulk-button');
    bulkButtons.forEach(button => {
      button.addEventListener('click', event => {
        if (!event.isTrusted) {
          return;
        }
        const targetVisibility = normalizeStatusVisibility(event.currentTarget.dataset.visibility);
        applyUnitVisibilityBulk(unitName, targetVisibility);
      });
    });
  }

  {
    const displayModeButtons = newSheet.querySelectorAll('.dx3-round-check-display-mode-button');
    displayModeButtons.forEach(button => {
      button.addEventListener('click', event => {
        if (!event.isTrusted) {
          return;
        }
        applyDx3RoundCheckDisplayMode(unitName, event.currentTarget.dataset.displayMode);
      });
    });
  }

  {
    const memoVisibilitySelect = newSheet.querySelector(`#${memoVisibilityId}`);
    if (memoVisibilitySelect) {
      const initialVisibility = normalizeStatusVisibility(unitList[unitName]['memoVisibility'] || 'public');
      memoVisibilitySelect.value = initialVisibility;
      const memoContainer = memoVisibilitySelect.closest('.dice-button.memo');
      if (memoContainer) {
        memoContainer.dataset.visibility = initialVisibility;
      }
      memoVisibilitySelect.addEventListener(
          'change',
          event => {
            if (!event.isTrusted) {
              return;
            }
            const selected = normalizeStatusVisibility(event.target.value);
            unitList[unitName]['memoVisibility'] = selected;
            const container = event.target.closest('.dice-button.memo');
            if (container) {
              container.dataset.visibility = selected;
            }
            unitStatusSecretSubmit(unitName);
          }
      );
    }
  }

  document.getElementById("sheet-area").appendChild(newSheet);
  
  {
    const option = document.createElement('option');
    option.setAttribute('value', unitId);
    option.dataset.unitId = unitId;
    option.dataset.unitName = option.textContent = unitName;

    const selector = document.getElementById('message-picture-selector');
    selector.querySelector(`option[data-unit-id="${unitId}"]`)?.remove();
    selector.appendChild(option);
  }
  
  {
    const selector = document.createElement('select');

    const label = document.createElement('label');
    label.dataset.unitId = unitId;
    label.textContent = "画像";
    label.appendChild(selector);

    document.querySelector('.comm-config-area .picture-select-area').appendChild(label);
  }

  {
    const messagePictureArea = newSheet.querySelector('.message-picture-area');
    const pictureList = messagePictureArea.querySelector('.picture-list');

    messagePictureArea.querySelector('.button.add').addEventListener(
        'click',
        () => {
          const pictureId = randomId(12);

          addPictureSettings(unitName, pictureId);

          refreshUnitPictureSelector(unitId);
          saveUnitPictureSettings(unitId);
        }
    );

    messagePictureArea.querySelector('.button.del').addEventListener(
        'click',
        () => {
          const lastItem = pictureList.querySelector('li:not(.default)');

          if (lastItem != null) {
            lastItem.remove();

            refreshUnitPictureSelector(unitId);
            saveUnitPictureSettings(unitId);
          }
        }
    );
  }
  
  const status = unitList[unitName]['sttnames'] || setStatus;
  for (let i in status){
    if (isInternalUnitStatusNameInUi(status[i])) {
      continue;
    }
    unitRemoconAdd(unitName,status[i]);
  }
  unitStatusNameUpdate(unitName);
  
  paletteSet(unitId, paletteDefault);
  
  autosize(document.getElementById('chat-palette-comm-unit-'+unitId));
  autosize(document.getElementById('memo-unit-'+unitId));
  let remoconIndex = 0;
  while (document.getElementById(`edit-stt-${unitId}-${remoconIndex}-value`)) {
    autosize(document.getElementById(`edit-stt-${unitId}-${remoconIndex}-value`));
    remoconIndex++;
  }
  autosize(document.getElementById(`edit-stt-${unitId}-memo-value`));
  refreshDx3Controls(unitName);

  document.querySelector('body').dispatchEvent(new Event('unit-added'));
}
function unitStatusNameUpdate(unitName){
  if(!unitList[unitName]){ return }
  const unitId = unitList[unitName]['id'];
  unitList[unitName]['sttnames'] = [];
  const statusSecret = {};
  let i = 0;
  while (document.getElementById(`edit-stt-${unitId}-${i}-name`)) {
    const nameInput = document.getElementById(`edit-stt-${unitId}-${i}-name`);
    let sttName = nameInput.value
    .replace('>','＞')
    .replace('<','＜')
    .replace('#','＃');
    const container = nameInput.closest('.dice-button');
    if (container) {
      container.dataset.stt = sttName || '';
      const labelNode = container.querySelector('.status-label-text');
      if (labelNode && labelNode.textContent === '') {
        labelNode.textContent = nameInput.value?.trim() ?? '';
      }
    }
    if(sttName && !isInternalUnitStatusNameInUi(sttName)){
      unitList[unitName]['sttnames'].push(sttName);
      const visibilitySelect = document.getElementById(`edit-stt-${unitId}-${i}-visibility`);
      const visibility = visibilitySelect ? normalizeStatusVisibility(visibilitySelect.value) : 'public';
      if (container) {
        container.dataset.visibility = visibility;
      }
      if(visibility !== 'public'){
        statusSecret[sttName] = visibility;
      }
    }
    i++;
  }
  unitList[unitName]['statusSecret'] = statusSecret;
  {
    const memoVisibilitySelect = document.getElementById(`edit-stt-${unitId}-memo-visibility`);
    const memoContainer = memoVisibilitySelect ? memoVisibilitySelect.closest('.dice-button.memo') : null;
    const memoVisibility = memoVisibilitySelect ? normalizeStatusVisibility(memoVisibilitySelect.value) : 'public';
    unitList[unitName]['memoVisibility'] = memoVisibility;
    if (memoContainer) {
      memoContainer.dataset.visibility = memoVisibility;
    }
  }
}
function unitStatusFormUpdate(unitName){
  const unitId = unitList[unitName]['id'];
  let values = {};
  let i = 0;
  while (document.getElementById(`edit-stt-${unitId}-${i}-name`)) {
    const sttName = document.getElementById(`edit-stt-${unitId}-${i}-name`).value;
    values[sttName] = document.getElementById(`edit-stt-${unitId}-${i}-value`).value;
    i++;
  }
  i = 0;
  for (let label of unitList[unitName]['sttnames']){
    const formName  = document.getElementById(`edit-stt-${unitId}-${i}-name`);
    const formValue = document.getElementById(`edit-stt-${unitId}-${i}-value`);
    if(formName){
      formName.value = label;
      formValue.value = (values[label] != null) ? values[label] : '';
      const container = formName.closest('.dice-button');
      if (container) {
        container.dataset.stt = label || '';
        const labelNode = container.querySelector('.status-label-text');
        if (labelNode) {
          labelNode.textContent = label;
        }
        const visibilitySelect = container.querySelector('.status-visibility-toggle');
        if (visibilitySelect) {
          const mapped = unitList[unitName]['statusSecret'] && unitList[unitName]['statusSecret'][label];
          const visibility = normalizeStatusVisibility(mapped);
          visibilitySelect.value = visibility;
          container.dataset.visibility = visibility;
        }
      }
      if (typeof updateStatusRemoconValue === 'function') {
        const currentValue = unitList[unitName]['status'] ? unitList[unitName]['status'][label] : '';
        updateStatusRemoconValue(unitName, label, currentValue ?? '');
      }
    }
    else {
      unitRemoconAdd(unitName, label, values[label]);
    }
    i++;
  }
  while (document.getElementById(`edit-stt-${unitId}-${i}-name`)) {
    unitRemoconDel(unitName);
    i++;
  }
  document.getElementById(`edit-stt-${unitId}-memo-value`).value
    = unitList[unitName]['memo']
      .replace(/<br>/g,"\n")
      .replace(/&lt;/g,"<")
      .replace(/&gt;/g,">");
  {
    const memoVisibilitySelect = document.getElementById(`edit-stt-${unitId}-memo-visibility`);
    if (memoVisibilitySelect) {
      const visibility = normalizeStatusVisibility(unitList[unitName]['memoVisibility'] || 'public');
      memoVisibilitySelect.value = visibility;
      const memoContainer = memoVisibilitySelect.closest('.dice-button.memo');
      if (memoContainer) {
        memoContainer.dataset.visibility = visibility;
      }
    }
  }
  refreshDx3Controls(unitName);
}
// ステータス伸縮 ----------------------------------------
let statusRowWidth = 8;
function statusScale(value){
  if     (value === 'shrink'){ statusRowWidth = statusRowWidth >= 12 ? 12 : statusRowWidth+1; }
  else if(value === 'expand'){ statusRowWidth = statusRowWidth <=  3 ?  3 : statusRowWidth-1; }
  else if(Number.isNaN(value)){ statusRowWidth = value ? value : 1; }
  document.querySelector("#status #status-body").style.gridTemplateColumns = `repeat(${statusRowWidth}, 1fr)`;
  //localStorage.setItem(roomId+'-statusRowWidth', statusRowWidth);
}
// シート開閉 ----------------------------------------
let sheetOpenCheck = 1;
function sheetOpen(){
  if (selectedSheet !== 'default' && selectedSheet !== 'memo' && romMode) {
    sheetClose();
    return;
  }

  document.getElementById('sheet-area').classList.remove('closed');
  sheetOpenCheck = 1;

  document.getElementById('sheet-area').dispatchEvent(new Event('sheet-open'));
}
function sheetClose(){
  document.getElementById('sheet-area').classList.add('closed');
  sheetOpenCheck = 0;

  document.getElementById('sheet-area').dispatchEvent(new Event('sheet-close'));
}
function sheetSelect(id){
  const name = unitIdToName[id]
  document.querySelectorAll('.sheet[id^=sheet]').forEach( obj => {
    obj.classList.add('hidden');
  });
  document.getElementById('sheet-unit-'+id).classList.remove('hidden');
  selectedSheet = id;
  if(id !== 'default' && id !== 'memo'){
    autosizeUpdate(document.getElementById(`edit-stt-${id}-memo-value`));
    autosizeUpdate(document.getElementById('memo-unit-'+id));
  }
  document.querySelectorAll('#status-body > dl').forEach( obj => {
    obj.classList.toggle('selected', obj.dataset.name === name);
  });
}
// ユニットのシートを切り替えるショートカット用 ----------------------------------------
function sheetSelectPreviousUnit() {
  sheetSelectSiblingUnit(-1);
}
function sheetSelectNextUnit() {
  sheetSelectSiblingUnit(+1);
}
/**
 * @param {int} offset
 */
function sheetSelectSiblingUnit(offset) {
  const selectedUnitName =
      document.querySelector('#sheet-area > [id^="sheet-unit-"]:not(.hidden)')
          ?.querySelector('.chara-name')
          ?.textContent.trim();

  if (selectedUnitName == null) {
    return;
  }

  const selectedUnitElement =
      document.querySelector(`#status-body > [data-name="${selectedUnitName}"]`);

  if (selectedUnitElement == null) {
    return;
  }

  let element = selectedUnitElement;
  let unresolvedOffset = Math.round(offset);

  while (unresolvedOffset !== 0) {
    if (unresolvedOffset > 0) {
      element = element.nextElementSibling ?? element.parentElement.firstElementChild;
      unresolvedOffset--;
    } else {
      element = element.previousElementSibling ?? element.parentElement.lastElementChild;
      unresolvedOffset++;
    }
  }

  const m = element.id.match(/^stt-unit-(.+?)$/);
  const targetUnitId = m[1];

  sheetSelect(targetUnitId);
}
// チャットパレット編集 ----------------------------------------
function paletteEditOpen(id){ // 編集画面を開く
  document.querySelector(`#sheet-unit-${id} .chat-palette-frame`).classList.add('editing');
}
function paletteEditSave(id){ // 編集画面を閉じて保存
  document.querySelector(`#sheet-unit-${id} .chat-palette-frame`).classList.remove('editing');
  
  let textData = document.querySelector(`#sheet-unit-${id} .chat-palette.texts`).value;
  
  //localStorage.setItem(roomId+'-palette', JSON.stringify(chatPalettes));
  const unitName = unitIdToName[id];
  if(unitList[unitName]['palette'] !== textData){
    unitList[unitName]['palette'] = textData;
    paletteSet(id,textData);
    commSend('/paletteupdate '+textData, 0, unitName, (unitList[unitName]['color']||'') );
  }
}
// チャットパレットセット ----------------------------------------
let paletteParams = {};
let diceParams = {};
function paletteSet(id,textData){ // テキストからセレクトボックスへセット
  const select = document.querySelector(`#sheet-unit-${id} .chat-palette.lines`);
  if(select.style.display === 'none'){ return; } // 編集中は止める
  const lines = textData.split(/\n/g);
  while (0 < select.childNodes.length) {
    select.removeChild(select.childNodes[0]);
  }
  paletteParams[id] = {};
  for(let i=0; i<lines.length; i++){
    if(toHalfWidth(lines[i]).match(/^\/\/(.*?)[=＝](.*)$/)){
      const varName = RegExp.$1.toLowerCase();
      const varText = RegExp.$2;
      paletteParams[id][varName] = varText;
    }
  }
  let detailsOn = 0;
  for(let i=0; i<lines.length; i++){
    if(lines[i].match(/^###(.+)$/)){
      let details = document.createElement("details");
      let summary = document.createElement("summary");
      summary.innerHTML = tagConvert(RegExp.$1);
      details.appendChild(summary);
      select.appendChild(details);
      detailsOn = 1;
    }
    else if(lines[i].match(/^###$/)){
      detailsOn = 0;
    }
    else {
      let op = document.createElement("span");
      const [text, type] = paletteLineParamReplace(id, lines[i]);
      if(type){ op.classList.add(type) }
      op.innerHTML = tagConvert(text, {noStandardTooltip: type === 'param'});
      op.dataset.value = lines[i].replace(/\s+;.+$/, '');
      op.tabIndex = '0';
      if(detailsOn){ select.lastElementChild.appendChild(op); }
      else         { select.appendChild(op); }
    }
  }
}
function paletteLineParamReplace(id,text){
  if(text === '') { return ['　'] }
  text = htmlEscape(text);
  const unitName = unitIdToName[id];
  const unitStatusNames = (unitList[unitName]?.sttnames ?? [])
      .filter(x => !isReservedUnitStatusNameInUi(x))
      .map(x => x.toLowerCase());
  const modifierVariableNames = isDx3System() ? DX3_MODIFIER_FIELDS.map(x => x.toLowerCase()) : [];
  const availableStatusNames = unitStatusNames.concat(modifierVariableNames);
  if(text.match(/^\/\/(.*?)[=＝](.*)$/)){ return [`<b>${RegExp.$1}</b><div><input data-label="${RegExp.$1}" value="${RegExp.$2}" onchange="paletteLineParamChange('${id}',this)"></div>`, 'param']; }
  else {
    return [text.replace(/[{｛](.+?)[｝}]/gi, function(raw, varNameRaw){
      const varName = toHalfWidth(varNameRaw).toLowerCase();
      if     (varName in diceParams)       { return `<i class="dice-param">${raw}</i>` }
      else if(varName in paletteParams[id]){ return `<i class="palette-param">${raw}</i>` }
      else if(availableStatusNames.includes(varName)){ return `<i class="unit-status">${raw}</i>` }
      else if(['ROUND'].map(x => x.toLowerCase()).includes(varName)){ return `<i class="room-status">${raw}</i>` }
      else { return raw };
    })]
  }
}
function paletteLineParamChange(id,obj){
  const unitName = unitIdToName[id];
  const label = obj.dataset.label;
  const value = obj.value;
  
  obj.closest("span[data-value]").dataset.value = '//'+label+'='+value;
  
  const reg = new RegExp('^//'+label+'[=＝].*$', 'gm');
  unitList[unitName]['palette'] = document.querySelector(`#sheet-unit-${id} .chat-palette.texts`).value.replace(reg, '//'+label+'='+value);
  document.querySelector(`#sheet-unit-${id} .chat-palette.texts`).value = unitList[unitName]['palette'];
  commSend('/paletteupdate '+unitList[unitName]['palette'], 0, unitName, (unitList[unitName]['color']||'') );
}
// チャットパレット取得 ----------------------------------------
async function paletteGet(unitName){
  const file = './palette/' + encodeURIComponent(unitName) + '.txt';
  let palette;
  fetch(file)
  .then(response => {
    if (response.ok) {
      return response.text();
    } else {
      return '';
    }
  })
  .then(text => {
    return text;
  });
}
// 個人メモ保存 ----------------------------------------
function sheetMemoSave(obj, name){
  roomConfig.sheetMemo[name] = obj.value;
  saveRoomConfig();
}

// 発言者画像 ----------------------------------------
const pictureCropPositionMin = -200;
const pictureCropPositionMax = 200;

function normalizePictureCropPosition(value, fallback = 50) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return Math.min(pictureCropPositionMax, Math.max(pictureCropPositionMin, parsed));
}
function normalizePictureCropZoom(value, fallback = 1) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }

  return Math.min(8, Math.max(1, parsed));
}
function setPictureCropMetadata(node, x = 50, y = 50, zoom = 1) {
  node.dataset.pictureX = `${normalizePictureCropPosition(x)}`;
  node.dataset.pictureY = `${normalizePictureCropPosition(y)}`;
  node.dataset.pictureZoom = `${normalizePictureCropZoom(zoom)}`;
}
function getPictureCropMetadata(node) {
  return {
    'x': normalizePictureCropPosition(node?.dataset?.pictureX),
    'y': normalizePictureCropPosition(node?.dataset?.pictureY),
    'zoom': normalizePictureCropZoom(node?.dataset?.pictureZoom),
  };
}
function createDefaultPictureSettingsNode(unitId) {
  const node = document.createElement('li');
  node.classList.add('default');
  node.dataset.id = '__default__';
  node.dataset.label = 'デフォルト';
  node.dataset.pictureUrl = '';
  setPictureCropMetadata(node);

  {
    const label = document.createElement('p');
    label.classList.add('picture-default-name');
    label.textContent = 'デフォルト';

    node.appendChild(label);
  }

  {
    const actions = document.createElement('div');
    actions.classList.add('picture-actions');

    const adjustButton = document.createElement('button');
    adjustButton.classList.add('picture-crop-button');
    adjustButton.textContent = '表示位置調整';
    adjustButton.setAttribute('type', 'button');
    adjustButton.addEventListener('click', () => openPictureCropDialog(unitId, '__default__'));

    actions.appendChild(adjustButton);
    node.appendChild(actions);
  }

  return node;
}
function getOrCreateDefaultPictureSettingsNode(unitId) {
  const sheet = document.getElementById(`sheet-unit-${unitId}`);
  const pictureList = sheet?.querySelector('.message-picture-area .picture-list');
  if (pictureList == null) {
    return null;
  }

  let node = pictureList.querySelector('li.default[data-id="__default__"]');
  if (node == null) {
    node = createDefaultPictureSettingsNode(unitId);
    pictureList.prepend(node);
  }

  if (node.dataset.pictureX == null || node.dataset.pictureY == null || node.dataset.pictureZoom == null) {
    setPictureCropMetadata(node);
  }

  return node;
}
function updateDefaultPictureSettingsNode(unitId, pictureUrl) {
  const node = getOrCreateDefaultPictureSettingsNode(unitId);
  if (node == null) {
    return null;
  }

  const resolvedUrl = pictureUrl ?? node.dataset.pictureUrl ?? '';
  node.dataset.label = 'デフォルト';
  node.dataset.pictureUrl = resolvedUrl;

  let defaultLabelNode = node.querySelector('.picture-default-name');
  if (defaultLabelNode == null) {
    defaultLabelNode = document.createElement('p');
    defaultLabelNode.classList.add('picture-default-name');
    node.prepend(defaultLabelNode);
  }
  defaultLabelNode.textContent = 'デフォルト';

  const legacyNameInput = node.querySelector('label.picture-name > input');
  if (legacyNameInput != null) {
    legacyNameInput.value = 'デフォルト';
  }

  const legacyUrlInput = node.querySelector('label.picture-url > input');
  if (legacyUrlInput != null) {
    legacyUrlInput.value = resolvedUrl;
  }

  return node;
}

const pictureCropDialogState = {
  'dialog': null,
  'previewViewportNode': null,
  'previewImageNode': null,
  'positionXNode': null,
  'positionYNode': null,
  'zoomRangeNode': null,
  'zoomValueNode': null,
  'targetPictureNode': null,
  'targetUnitId': null,
  'targetPictureId': null,
  'x': 50,
  'y': 50,
  'zoom': 1,
  'dragPointerId': null,
  'dragStartClientX': 0,
  'dragStartClientY': 0,
  'dragStartX': 50,
  'dragStartY': 50,
};

function formatPictureCropPosition(value) {
  return normalizePictureCropPosition(value).toFixed(1);
}
function formatPictureCropNumber(value) {
  return `${Math.round(Number(value) * 1000) / 1000}`;
}
function formatPictureCropZoom(value) {
  return normalizePictureCropZoom(value).toFixed(2);
}
function updatePictureCropPreview() {
  const previewImageNode = pictureCropDialogState.previewImageNode;
  if (previewImageNode == null) {
    return;
  }

  const x = normalizePictureCropPosition(pictureCropDialogState.x);
  const y = normalizePictureCropPosition(pictureCropDialogState.y);
  const zoom = normalizePictureCropZoom(pictureCropDialogState.zoom);
  pictureCropDialogState.x = x;
  pictureCropDialogState.y = y;
  pictureCropDialogState.zoom = zoom;

  const zoomText = formatPictureCropNumber(zoom);
  const rect = pictureCropDialogState.previewViewportNode?.getBoundingClientRect();
  const offsetX = rect != null ? ((x - 50) / 100) * rect.width : 0;
  const offsetY = rect != null ? ((y - 50) / 100) * rect.height : 0;
  const offsetXText = formatPictureCropNumber(offsetX);
  const offsetYText = formatPictureCropNumber(offsetY);

  previewImageNode.style.backgroundPosition = `calc(50% + ${offsetXText}px) calc(50% + ${offsetYText}px)`;
  previewImageNode.style.backgroundSize = 'cover';
  previewImageNode.style.transform = `scale(${zoomText})`;

  if (pictureCropDialogState.positionXNode != null) {
    pictureCropDialogState.positionXNode.textContent = formatPictureCropPosition(x);
  }
  if (pictureCropDialogState.positionYNode != null) {
    pictureCropDialogState.positionYNode.textContent = formatPictureCropPosition(y);
  }
  if (pictureCropDialogState.zoomRangeNode != null) {
    const zoomText = formatPictureCropZoom(zoom);
    if (pictureCropDialogState.zoomRangeNode.value !== zoomText) {
      pictureCropDialogState.zoomRangeNode.value = zoomText;
    }
  }
  if (pictureCropDialogState.zoomValueNode != null) {
    pictureCropDialogState.zoomValueNode.textContent = formatPictureCropZoom(zoom);
  }
}
function closePictureCropDialog() {
  const dialog = pictureCropDialogState.dialog;
  if (dialog != null && dialog.open) {
    dialog.close();
  }
}
function onPictureCropPointerMove(event) {
  if (pictureCropDialogState.dragPointerId == null || pictureCropDialogState.dragPointerId !== event.pointerId) {
    return;
  }

  const rect = pictureCropDialogState.previewViewportNode?.getBoundingClientRect();
  if (rect == null || rect.width <= 0 || rect.height <= 0) {
    return;
  }

  const deltaX = event.clientX - pictureCropDialogState.dragStartClientX;
  const deltaY = event.clientY - pictureCropDialogState.dragStartClientY;

  pictureCropDialogState.x = normalizePictureCropPosition(
      pictureCropDialogState.dragStartX + (deltaX / rect.width) * 100,
  );
  pictureCropDialogState.y = normalizePictureCropPosition(
      pictureCropDialogState.dragStartY + (deltaY / rect.height) * 100,
  );

  updatePictureCropPreview();
}
function onPictureCropPointerUp(event) {
  if (pictureCropDialogState.dragPointerId == null || pictureCropDialogState.dragPointerId !== event.pointerId) {
    return;
  }

  pictureCropDialogState.dragPointerId = null;
  pictureCropDialogState.previewViewportNode?.classList.remove('dragging');

  if (pictureCropDialogState.previewViewportNode?.hasPointerCapture(event.pointerId)) {
    pictureCropDialogState.previewViewportNode.releasePointerCapture(event.pointerId);
  }
}
function openPictureCropDialog(unitId, pictureId) {
  const dialog = pictureCropDialogState.dialog;
  if (dialog == null || pictureCropDialogState.previewImageNode == null) {
    return;
  }

  const sheet = document.getElementById(`sheet-unit-${unitId}`);
  if (sheet == null) {
    return;
  }

  const pictureSettingsNode = sheet.querySelector(`.picture-list > [data-id="${pictureId}"]`);
  if (pictureSettingsNode == null) {
    return;
  }

  const isDefaultPicture = pictureSettingsNode.dataset.id === '__default__';
  let rawUrl = '';
  if (isDefaultPicture) {
    rawUrl = (pictureSettingsNode.dataset.pictureUrl ?? pictureSettingsNode.querySelector('label.picture-url > input')?.value ?? '').trim();
  } else {
    rawUrl = (pictureSettingsNode.querySelector('label.picture-url > input')?.value ?? '').trim();
  }
  if (rawUrl === '') {
    alert('ＵＲＬを入力してから表示位置を調整してください。');
    return;
  }

  const resolvedUrl = resolveCloudAssetUrl(rawUrl);
  const crop = getPictureCropMetadata(pictureSettingsNode);

  pictureCropDialogState.targetPictureNode = pictureSettingsNode;
  pictureCropDialogState.targetUnitId = unitId;
  pictureCropDialogState.targetPictureId = pictureId;
  pictureCropDialogState.x = crop.x;
  pictureCropDialogState.y = crop.y;
  pictureCropDialogState.zoom = crop.zoom;

  pictureCropDialogState.previewImageNode.style.backgroundImage = `url("${String(resolvedUrl).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}")`;
  const shouldOpenDialog = !dialog.open;
  if (shouldOpenDialog) {
    dialog.showModal();
  }

  updatePictureCropPreview();
  if (shouldOpenDialog) {
    requestAnimationFrame(updatePictureCropPreview);
  }
}
{
  const dialog = document.getElementById('dialog-picture-crop');
  if (dialog != null) {
    pictureCropDialogState.dialog = dialog;
    pictureCropDialogState.previewViewportNode = dialog.querySelector('.picture-crop-preview-viewport');
    pictureCropDialogState.previewImageNode = dialog.querySelector('.picture-crop-preview-image');
    pictureCropDialogState.positionXNode = dialog.querySelector('.picture-crop-position-view .value-x');
    pictureCropDialogState.positionYNode = dialog.querySelector('.picture-crop-position-view .value-y');
    pictureCropDialogState.zoomRangeNode = dialog.querySelector('.picture-crop-zoom-range');
    pictureCropDialogState.zoomValueNode = dialog.querySelector('.picture-crop-zoom-view .value-zoom');

    const viewportNode = pictureCropDialogState.previewViewportNode;
    viewportNode?.addEventListener('pointerdown', event => {
      if (event.button !== 0) {
        return;
      }

      event.preventDefault();
      pictureCropDialogState.dragPointerId = event.pointerId;
      pictureCropDialogState.dragStartClientX = event.clientX;
      pictureCropDialogState.dragStartClientY = event.clientY;
      pictureCropDialogState.dragStartX = pictureCropDialogState.x;
      pictureCropDialogState.dragStartY = pictureCropDialogState.y;

      viewportNode.classList.add('dragging');
      viewportNode.setPointerCapture(event.pointerId);
    });
    viewportNode?.addEventListener('pointermove', onPictureCropPointerMove);
    viewportNode?.addEventListener('pointerup', onPictureCropPointerUp);
    viewportNode?.addEventListener('pointercancel', onPictureCropPointerUp);
    viewportNode?.addEventListener(
        'wheel',
        event => {
          event.preventDefault();
          const step = event.shiftKey ? 0.25 : 0.1;
          if (event.deltaY < 0) {
            pictureCropDialogState.zoom += step;
          } else if (event.deltaY > 0) {
            pictureCropDialogState.zoom -= step;
          }
          updatePictureCropPreview();
        },
        {'passive': false},
    );

    pictureCropDialogState.zoomRangeNode?.addEventListener('input', event => {
      const inputNode = event.target;
      pictureCropDialogState.zoom = normalizePictureCropZoom(inputNode.value);
      updatePictureCropPreview();
    });

    dialog.querySelector('.picture-crop-buttons > .reset')?.addEventListener('click', () => {
      pictureCropDialogState.x = 50;
      pictureCropDialogState.y = 50;
      pictureCropDialogState.zoom = 1;
      updatePictureCropPreview();
    });
    dialog.querySelector('.picture-crop-buttons > .cancel')?.addEventListener('click', closePictureCropDialog);
    dialog.querySelector('.picture-crop-buttons > .apply')?.addEventListener('click', () => {
      const targetPictureNode = pictureCropDialogState.targetPictureNode;
      const targetUnitId = pictureCropDialogState.targetUnitId;
      const targetPictureId = pictureCropDialogState.targetPictureId;
      if (targetPictureNode == null || targetUnitId == null || targetPictureId == null) {
        closePictureCropDialog();
        return;
      }

      setPictureCropMetadata(
          targetPictureNode,
          pictureCropDialogState.x,
          pictureCropDialogState.y,
          pictureCropDialogState.zoom,
      );

      refreshUnitPictureSelector(targetUnitId, targetPictureId);
      saveUnitPictureSettings(targetUnitId);
      closePictureCropDialog();
    });

    dialog.addEventListener('close', () => {
      pictureCropDialogState.dragPointerId = null;
      pictureCropDialogState.previewViewportNode?.classList.remove('dragging');
      pictureCropDialogState.targetPictureNode = null;
      pictureCropDialogState.targetUnitId = null;
      pictureCropDialogState.targetPictureId = null;
    });
  }
}

function addPictureSettings(unitName, pictureId, pictureName = null, pictureUrl = null, pictureX = 50, pictureY = 50, pictureZoom = 1) {
  if (!(unitName in unitList)) {
    console.warn(`Unit "${unitName}" is not found.`);
    return;
  }

  const unitId = unitList[unitName]['id'];
  const sheet = document.getElementById(`sheet-unit-${unitId}`);

  if (sheet == null) {
    return;
  }

  const pictureList = sheet.querySelector('.message-picture-area .picture-list');

  if (pictureId === '__default__') {
    const defaultNode = updateDefaultPictureSettingsNode(unitId, pictureUrl);
    if (defaultNode == null) {
      return;
    }

    setPictureCropMetadata(defaultNode, pictureX, pictureY, pictureZoom);

    refreshUnitPictureSelector(unitId);
    return;
  }

  let pictureListItem = pictureList.querySelector(`li[data-id="${pictureId}"]`);

  if (pictureListItem == null) {
    pictureListItem = document.createElement('li');
    pictureListItem.dataset.id = pictureId;
    setPictureCropMetadata(pictureListItem);

    {
      const label = document.createElement('label');
      label.classList.add('picture-name');
      label.textContent = '識別名';

      const input = document.createElement('input');
      input.setAttribute('type', 'text');
      input.addEventListener('input', () => refreshUnitPictureSelector(unitId, pictureId));
      input.addEventListener('change', () => refreshUnitPictureSelector(unitId, pictureId));
      input.addEventListener('blur', () => saveUnitPictureSettings(unitId));

      label.appendChild(input);
      pictureListItem.appendChild(label);
    }

    {
      const label = document.createElement('label');
      label.classList.add('picture-url');
      label.textContent = 'ＵＲＬ';

      const input = document.createElement('input');
      input.setAttribute('type', 'text');
      input.setAttribute('placeholder', 'https://...');
      input.addEventListener('input', () => refreshUnitPictureSelector(unitId, pictureId));
      input.addEventListener('change', () => refreshUnitPictureSelector(unitId, pictureId));
      input.addEventListener('blur', () => saveUnitPictureSettings(unitId));

      label.appendChild(input);
      pictureListItem.appendChild(label);
    }

    {
      const actions = document.createElement('div');
      actions.classList.add('picture-actions');

      const cropButton = document.createElement('button');
      cropButton.classList.add('picture-crop-button');
      cropButton.textContent = '表示位置調整';
      cropButton.setAttribute('type', 'button');
      cropButton.addEventListener('click', () => openPictureCropDialog(unitId, pictureId));

      actions.appendChild(cropButton);
      pictureListItem.appendChild(actions);
    }

    pictureList.appendChild(pictureListItem);

    refreshUnitPictureSelector(unitId);
  }

  setPictureCropMetadata(pictureListItem, pictureX, pictureY, pictureZoom);

  if (pictureName != null) {
    const input = pictureListItem.querySelector('label.picture-name > input');
    input.value = pictureName;
    input.dispatchEvent(new Event('change'));
  }

  if (pictureUrl != null) {
    const input = pictureListItem.querySelector('label.picture-url > input');
    input.value = pictureUrl;
    input.dispatchEvent(new Event('change'));
  }

  refreshUnitPictureSelector(unitId, pictureId);
}
function refreshUnitPictureSelector(unitId, pictureId = null) {
  const unitPictureSelector = document.querySelector(`.comm-config-area .picture-area .picture-select-area label[data-unit-id="${unitId}"] select`);
  const sheet = document.getElementById(`sheet-unit-${unitId}`);

  if (unitPictureSelector == null || sheet == null) {
    return;
  }

  if (pictureId != null) {
    const option = unitPictureSelector.querySelector(`option[data-picture-id="${pictureId}"]`);
    if (option == null) {
      return;
    }

    const pictureSettingsNode = sheet.querySelector(`.picture-list > [data-id="${pictureId}"]`);
    if (pictureSettingsNode == null) {
      return;
    }

    let pictureName = '';
    let pictureUrl = '';
    if (pictureSettingsNode.classList.contains('default') || pictureSettingsNode.dataset.id === '__default__') {
      pictureName = pictureSettingsNode.dataset.label ?? 'デフォルト';
      pictureUrl = pictureSettingsNode.dataset.pictureUrl ?? pictureSettingsNode.querySelector('label.picture-url > input')?.value ?? '';
    } else {
      pictureName = pictureSettingsNode.querySelector('label.picture-name > input').value;
      pictureUrl = pictureSettingsNode.querySelector('label.picture-url > input').value;
    }
    const crop = getPictureCropMetadata(pictureSettingsNode);

    option.textContent = pictureName;
    option.value = pictureUrl;
    option.dataset.pictureX = `${crop.x}`;
    option.dataset.pictureY = `${crop.y}`;
    option.dataset.pictureZoom = `${crop.zoom}`;

    return;
  }

  unitPictureSelector.innerHTML = '';

  sheet.querySelectorAll('.picture-list > *').forEach(
      pictureSettingsNode => {
        const option = document.createElement('option');
        option.dataset.pictureId = pictureSettingsNode.dataset.id ?? '';
        const crop = getPictureCropMetadata(pictureSettingsNode);
        option.dataset.pictureX = `${crop.x}`;
        option.dataset.pictureY = `${crop.y}`;
        option.dataset.pictureZoom = `${crop.zoom}`;

        if (pictureSettingsNode.classList.contains('default')) {
          option.textContent = pictureSettingsNode.dataset.label ?? 'デフォルト';
          option.value = pictureSettingsNode.dataset.pictureUrl ?? '';
        } else {
          const pictureName = pictureSettingsNode.querySelector('label.picture-name > input').value;
          const pictureUrl = pictureSettingsNode.querySelector('label.picture-url > input').value;

          option.textContent = pictureName;
          option.value = pictureUrl;
        }

        unitPictureSelector.appendChild(option);
      }
  );
}
async function saveUnitPictureSettings(unitId) {
  const sheet = document.getElementById(`sheet-unit-${unitId}`);

  if (sheet == null) {
    return;
  }

  const unitName = sheet.querySelector('h2.chara-name').textContent.trim();
  const settings = [];

  sheet.querySelectorAll(`.picture-list > [data-id]`).forEach(
      node => {
        const id = node.dataset.id;
        const name = id === '__default__' ? (node.dataset.label ?? 'デフォルト') : (node.querySelector('label.picture-name > input')?.value ?? '');
        const url = id === '__default__'
            ? (node.dataset.pictureUrl ?? node.querySelector('label.picture-url > input')?.value ?? '')
            : (node.querySelector('label.picture-url > input')?.value ?? '');
        const crop = getPictureCropMetadata(node);

        if (id === '__default__' && (url == null || url === '')) {
          return;
        }

        settings.push({id: id, name: name, url: url, x: crop.x, y: crop.y, zoom: crop.zoom});
      }
  );

  const json = JSON.stringify(settings);
  const uriEncoded = encodeURIComponent(json);
  const base64 = btoa(uriEncoded);

  commSend(
      `/picture-settings-update ${base64}`,
      0,
      unitName,
      unitList[unitName]['color'] ?? ''
  );
}
{
  const pictureArea = document.querySelector('.comm-config-area .picture-area');

  const unitSelector = pictureArea.querySelector('.unit-select-area select');

  function onUnitSelected() {
    const selectedUnitId = unitSelector.value;

    pictureArea.querySelectorAll('.picture-select-area > label').forEach(
        node => node.classList.toggle('active', node.dataset.unitId === selectedUnitId)
    );
  }

  unitSelector.addEventListener('input', onUnitSelected);
  unitSelector.addEventListener('change', onUnitSelected);
}

// 共有 ----------------------------------------
// 追加
function memoUpdate(){
  //const title = (shareMemo[num].split(/<br>/g))[0];
  //let newMemo = document.createElement('dt');
  //newMemo.innerHTML = title;
  //newMemo.setAttribute("onclick","memoSelect("+num+");");
  //document.getElementById("memo-body").appendChild(newMemo);
  document.getElementById("memo-list").innerHTML = '';
  let memoLength = 0;
  for (let i in shareMemo) {
    shareMemo[i] ||= '';
    let newMemo = document.createElement('li');

    const memoHeadline = document.createElement('span');
    memoHeadline.classList.add('headline');
    memoHeadline.innerHTML = tagConvert( (shareMemo[i].split(/\n/))[0] ).replace(/<.+?>/g,'');

    if (memoHeadline.innerHTML === '' && shareMemo[i].trim() === '') {
      newMemo.classList.add('removed');
    }
    newMemo.setAttribute("onclick","memoSelect("+i+");");
    newMemo.dataset.num = Number(i)+1;
    document.getElementById("memo-list").appendChild(newMemo);

    if (memoHeadline.innerHTML !== '') {
      newMemo.append(memoHeadline);

      const buttonToOpen = document.createElement('button');
      buttonToOpen.classList.add('to-open');
      newMemo.append(buttonToOpen);

      const openerIcon = document.createElement('span');
      openerIcon.classList.add('material-symbols-outlined', 'icon');
      openerIcon.textContent = 'open_with';
      buttonToOpen.append(openerIcon);

      buttonToOpen.addEventListener(
          'click',
          (memoIndex => {
            return event => {
              event.preventDefault();
              event.stopPropagation();

              memoShowModal(memoIndex);
            };
          })(i)
      );
    }

    if(shareMemo[i]){ memoLength++ }
  }
  document.getElementById('memo').dataset.num = memoLength;
}
// 選択
let selectedMemo = '';
function memoSelectAndZoom(num){
  memoSelect(num);

  const memoIndex = parseInt(num);
  const memoContainer = document.createElement('div');
  memoContainer.innerHTML = shareMemo[memoIndex] ? tagConvert(shareMemo[memoIndex]) : '';
  memoZoomModal.open(memoContainer);
}
function memoSelect(num){
  const memoValue = document.getElementById("sheet-memo-value");
  const memoView = document.getElementById("memo-view");
  memoValue.value    = shareMemo[num] ? htmlUnEscape(shareMemo[num]) : '';
  memoView.innerHTML = shareMemo[num] ? tagConvert(shareMemo[num]) : '';
  const numText = num === '' ? 'new' : (Number(num)+1).toString();
  document.querySelector('#sheet-unit-memo h2').dataset.num = numText;
  document.getElementById('sheet-unit-memo').dataset.num = numText;
  document.getElementById('sheet-unit-memo').dataset.memoMode = shareMemo[num] ? 'view' : 'edit';
  sheetSelect('memo');
  selectedMemo = num;
  sheetOpen();
  autosizeUpdate(memoValue);
}
function memoModeChange(type){
  document.getElementById('sheet-unit-memo').dataset.memoMode = type;
  autosizeUpdate(document.getElementById("sheet-memo-value"));
}
function memoShowModal(num = null){
  const dialog = document.getElementById('dialog-memo');
  if(num !== null){
    dialog.innerHTML = tagConvert(shareMemo[num]);
  }
  else {
    dialog.innerHTML = document.getElementById("memo-view").innerHTML;
  }
  dialog.showModal();

  readyModalDialogToClose(dialog);
}

/**
 * @param {HTMLDialogElement} dialog
 */
function readyModalDialogToClose(dialog) {
  dialog.addEventListener("click", function closeModal(e) {
    const rect = dialog.getBoundingClientRect();
    const inDialog =
        rect.top <= e.clientY &&
        e.clientY <= rect.top + rect.height &&
        rect.left <= e.clientX &&
        e.clientX <= rect.left + rect.width;
    if (!inDialog) {
      dialog.close();
      dialog.innerHTML = '';
      dialog.removeEventListener('click', closeModal);
    }
  });
}

function shrinkMemoList() {
  const sideBarNode = document.getElementById('sidebar');

  document.querySelector('#memo .button.shrink > .icon').textContent =
      sideBarNode.classList.toggle('memo-shrunken') ? 'expand_all' : 'collapse_all';
}

// レディチェック ----------------------------------------
function setReadyCheckMessage(message) {
  document.querySelector('#ready-check > .message').textContent = message ?? '';
}
function openReadyCheckWindow(encodedMessage = null) {
  setReadyCheckMessage(
      encodedMessage != null && encodedMessage !== ''
          ? decodeURI(atob(encodedMessage))
          : null
  );

  boxOpen('ready-check');
}

// タブ ----------------------------------------
// タブグループ追加
function tabGroupAdd(groupNum){
  if(!groupNum){
    groupNum = 1;
    while(document.getElementById('tab-group'+groupNum)){
      groupNum++;
    }
  }
  let newGroup = document.createElement('div');
  newGroup.setAttribute("id",'tab-group'+groupNum);
  newGroup.dataset.group = groupNum;
  newGroup.classList.add('box','tab-group');
  if(groupNum == 1){ newGroup.classList.add('main'); }
  else { newGroup.classList.add('sub'); }
  let setFontSize = roomConfig.fontSize[groupNum] || 100;
  newGroup.style.setProperty('--log-fontsize', setFontSize+'%');
  newGroup.innerHTML = `
  <div class="option">
    <i data-value="${setFontSize}">文字サイズ</i>
    <input class="option-fontsize-tab" type="range" min="80" max="120" step="1" value="${setFontSize}" oninput="fontSizeChange(this);">
    <hr>
    <button onclick="boxOpen('config-user','config-font')">フォントの詳細設定を開く</button>
  </div>`;
  if(document.getElementById('tab-group'+(groupNum-1))){
    document.getElementById('tab-group'+(groupNum-1)).after(newGroup);
  }
  else { document.getElementById("chat-area").appendChild(newGroup); }

  let tabList = document.createElement('ul');
  tabList.classList.add('tablist');
  newGroup.appendChild(tabList);
  new Sortable(tabList, {
    group: 'tablist',
    animation: 200,
    onStart: function(evt){
      document.getElementById('tab-add-area').classList.add('view');
    },
    onEnd: function(evt){
      document.getElementById('tab-add-area').classList.remove('view');
    },
    onAdd: function (evt) {
      const tab = document.getElementById(evt.item.dataset.target);
      evt.to.parentNode.append(tab);
      if(tab.classList.contains('view')){
        if(evt.from.parentNode.querySelector('.chat')){
          viewTabChange(evt.from.parentNode.querySelector('.chat').dataset.tab);
        }
      }
      viewTabChange(tab.dataset.tab);
      roomConfig.tab[tab.dataset.tab-1] = evt.to.parentNode.dataset.group;
      saveRoomConfig();
    },
  });
  let deleteButton = document.createElement('span');
  deleteButton.classList.add('button','delete');
  deleteButton.innerHTML = '× タブグループを削除';
  deleteButton.addEventListener('click', () => tabGroupDel(groupNum));
  newGroup.appendChild(deleteButton);

  if(document.querySelector('#tab-add-area li')){
    document.querySelectorAll('#tab-add-area li').forEach(obj => {
      tabList.appendChild(obj);
      const target = document.getElementById(obj.dataset.target);
      target.classList.add('view');
      newGroup.appendChild(target);
    });
  }

  {
    const switchArea = document.createElement('div');
    switchArea.classList.add('switch-area');

    for (const direction of ['previous', 'next']) {
      const button = document.createElement('button');
      button.dataset.direction = direction;

      switch (direction) {
        case 'previous':
          button.addEventListener('click', () => moveTabPrevious());
          break;
        case 'next':
          button.addEventListener('click', () => moveTabNext());
          break;
      }

      switchArea.appendChild(button);
    }

    newGroup.appendChild(switchArea);
  }

  tabQuantityCheck();
  
  return newGroup;
}
new Sortable(document.getElementById('tab-add-area'), {
  group: 'tablist',
  animation: 200,
  onStart: function(evt){
  },
  onEnd: function(evt){
  },
  onAdd: function (evt) {
    const tab = document.getElementById(evt.item.dataset.target);
    roomConfig.tab[tab.dataset.tab - 1] = tabGroupAdd();
    saveRoomConfig();
  },
});
// タブグループ削除
function tabGroupDel(num){
  if(document.getElementById('tab-group'+num)){
    if(document.querySelector(`#tab-group${num} logs`)){
      alert('タブグループ内にタブが残っています');
    }
    else {
      document.getElementById('tab-group'+num).remove();
    }
  }
  if(!document.querySelector(`.tab-group.main`)){
    if(document.querySelector(`.chat.view`)){
      const obj = document.querySelector(`.chat.view`);
      num = obj.parentNode.dataset.group;
      mainTabChange(num);
    }
  }
  tabQuantityCheck();
}
function tabQuantityCheck(){
  const quantity = document.querySelectorAll('.tab-group').length;
  const chatArea = document.getElementById('chat-area');
  chatArea.dataset.quantity = quantity;
}
// タブ追加
let tabnameToNum = {};
function tabAdd(tabNum){
  if(document.getElementById('chat-tab'+tabNum)){
    console.log(tabList[tabNum])
    document.getElementById('tablist-tab'+tabNum).innerHTML = tabList[tabNum];
    return;
  }
  let newTab = document.createElement('div');
  newTab.setAttribute("id",'chat-tab'+tabNum);
  newTab.classList.add('chat');
  newTab.dataset.tab = tabNum;
  newTab.innerHTML = `
    <div class="logs logs-font" id="chat-logs-tab${tabNum}" data-unread="0" onscroll="bottomCheck(${tabNum},this);"></div>
    <div class="input-form ${roomConfig.selectedAddress[tabNum]?'secret':''}  ${roomConfig.checkedOpenLater[tabNum]?'openlater':''}">
      <div class="comm-config-area">
        <div><select
          id="form-name-tab${tabNum}"
          class="form-name chara-name bold"
          style="color:${nameList[ roomConfig.selectedName[tabNum]||0 ]?.color}"
          onchange="nameChangeSub(${tabNum})">
            <option value="${roomConfig.selectedName[tabNum]||0}"></option>
        </select></div>
        <div class="address-area">
          <select id="form-address-tab${tabNum}" title="発言送信先" onchange="changeAddress(${tabNum})">
          <option value="${roomConfig.selectedAddress[tabNum]}"></option>
          </select>
          <label for="secret-openlater-tab${tabNum}" title="チェックを入れると、過去ログになった時には公開されます。">
            <input
              type="checkbox"
              id="secret-openlater-tab${tabNum}"
              ${roomConfig.checkedOpenLater[tabNum]?'checked':''}
              ${roomConfig.selectedAddress[tabNum]?'':'disabled'}
              onchange="changeAddress(${tabNum})"
            >
            <b>後で公開</b>
          </label>
        </div>
      </div>
      <div class="comm-area">
        <textarea type="text" class="form-comm autosize" id="form-comm-tab${tabNum}" rows="1" placeholder="Shift+Enterで改行"></textarea>
        <button onclick="formSubmit('form-comm-tab${tabNum}');">送信</button>
      </div>
    </div>
    <div class="notice-unread" onclick="scrollBottom('${tabNum}');" data-unread="0">▼新着発言</div>
    `;
  let targetGroup;
  if(window.matchMedia('(min-width:601px)').matches && roomConfig.tab && roomConfig.tab[tabNum-1]){
    targetGroup = roomConfig.tab[tabNum-1];
    if(!document.getElementById("tab-group"+targetGroup)){ targetGroup = tabGroupAdd(targetGroup); }
    else { targetGroup = document.getElementById("tab-group"+targetGroup) }
  }
  else {
    let maxGroup = 3;
    if(window.matchMedia('(max-width:600px)').matches){ maxGroup = 1 }
    let targetGroupNum = 1;
    while (targetGroupNum <= maxGroup) {
      if(!document.getElementById("tab-group"+maxGroup)){ targetGroup = tabGroupAdd(); break; }
      targetGroupNum++;
    }
    targetGroup ||= document.getElementById("tab-group"+maxGroup);
  }
  
  targetGroup.appendChild(newTab);
  autosize(document.getElementById('form-comm-tab'+tabNum));
  
  let newList = document.createElement('li');
  newList.setAttribute("id",'tablist-tab'+tabNum);
  newList.addEventListener("click",(e)=>{ viewTabChange(tabNum) });
  newList.dataset.target = 'chat-tab'+tabNum;
  newList.dataset.unread = 0;
  newList.innerHTML = tabList[tabNum];
  targetGroup.querySelector(".tablist").appendChild(newList);
  
  tabnameToNum[tabList[tabNum]] = tabNum;
  oldLogs[tabNum] = [];

  viewTabChange(tabNum);
  
  //着信SEタブに追加
  let newTr = document.createElement('tr');
  newTr.innerHTML = `
    <th>タブ${tabNum} 着信<br><small>(${tabList[tabNum]})</small></th>
    <td><select id="option-se-chat${tabNum}" oninput="seTypeChange(this,'chat',${tabNum})">${chatTypeOptions}</select></td>`;
  document.getElementById("option-se-tabs").appendChild(newTr);
  document.getElementById('option-se-chat'+tabNum).value = config.seType['chat'+tabNum] || defSeType['chat'];
}
// タブ切り替え
function viewTabChange(num){
  const thisTab = document.getElementById('chat-tab'+num);
  const tabs = thisTab.parentNode.querySelectorAll('.box .chat');
  const list = thisTab.parentNode.querySelectorAll('.tablist li');
  
  tabs.forEach(obj => { obj.classList.remove('view'); });
  thisTab.classList.add('view');
  
  list.forEach(obj => { obj.classList.remove('bold'); });
  document.getElementById('tablist-tab'+num).classList.add('bold');

  if(thisTab.parentNode.classList.contains('main')){
    mainTab = Number(num);
  }
  scrollBottom(num);
}
function mainTabChange(num){
  console.log(`mainTabChange(${num})`);
  const thisGroup = document.getElementById('chat-tab'+num).parentNode;
  document.querySelectorAll('#chat-area .tab-group').forEach(obj => {
    obj.classList.remove('main');
    obj.classList.add('sub');
  });
  thisGroup.classList.remove('sub');
  thisGroup.classList.add('main');
  document.getElementById('chat-area').prepend(thisGroup);
  document.getElementById('chat-area').prepend(document.getElementById('tab-add-area'));
  scrollBottom(mainTab);
  viewTabChange(num);
}
function tabToggle(num){
  const chatTab = document.getElementById('chat-tab'+num);
  chatTab.classList.toggle('close');
}
function moveTabPrevious() {
  if (mainTab) {
    const num = (mainTab > 1) ? mainTab - 1 : Object.keys(tabList).length;
    mainTabChange(num);
  } else {
    mainTabChange(1);
  }
}
function moveTabNext() {
  if (mainTab) {
    const num = (mainTab < Object.keys(tabList).length) ? mainTab + 1 : 1;
    mainTabChange(num);
  } else {
    mainTabChange(1);
  }
}
// ルーム設定のselectにセット
function tabOptionSet(){
  let options = '<option value="" disabled selected>対象のタブ';
  for(const key in tabList){ options += '<option>'+tabList[key]; }

  document.getElementById("tab-rename-list").innerHTML = options;
  document.getElementById("tab-delete-list").innerHTML = options;
}

// ユニット参照 ----------------------------------------
{
  /**
   * @param {HTMLElement} mouseEventTarget
   * @return {HTMLElement|null}
   */
  function findReferenceElement(mouseEventTarget) {
    return mouseEventTarget.classList.contains('unit-reference')
        ? mouseEventTarget
        : mouseEventTarget.closest('.unit-reference');
  }

  /**
   * @param {HTMLElement} unitReferenceElement
   * @return {string}
   */
  function getUnitNameByUnitReferenceElement(unitReferenceElement) {
    return unitReferenceElement.dataset.unitName;
  }

  /**
   * @param {string} unitName
   * @return {Array<{name: string, value: {current: int, max: int}}>}
   */
  function findStatusByUnitName(unitName) {
    const unitStatusElement = document.querySelector(`#status-body > [data-name="${unitName}"]`);

    if (unitStatusElement == null) {
      return [];
    }

    /** @var {Array<{name: string, value: {current: int, max: int}}>} */
    const statusItems = [];

    unitStatusElement.querySelectorAll('.details [data-stt*="HP"]:has(.value):has(.gauge)').forEach(
        statusElement => {
          const statusName = statusElement.dataset.stt;

          const valueElement = statusElement.querySelector('.value');
          const valueText = valueElement.textContent.trim();

          const [currentValue, maxValue] = valueText.split('/').map(x => parseInt(x));

          statusItems.push({name: statusName, value: {current: currentValue, max: maxValue}});
        }
    );

    return statusItems;
  }

  /**
   * @param {string} unitName
   * @param {Array<{name: string, value: {current: int, max: int}}>} statusItems
   * @return {HTMLElement}
   */
  function createUnitStatusViewElement(unitName, statusItems) {
    /**
     * @param {string} unitName
     * @return {HTMLElement}
     */
    function createUnitNameElement(unitName) {
      const element = document.createElement('span');
      element.classList.add('unit-name');
      element.textContent = unitName;

      return element;
    }

    /**
     * @param {Array<{name: string, value: {current: int, max: int}}>} statusItems
     * @return {HTMLElement}
     */
    function createStatusListElement(statusItems) {
      /**
       * @param {{name: string, value: {current: int, max: int}}} item
       * @return {HTMLLIElement}
       */
      function createItemElement(item) {
        /**
         * @param statusName
         * @return {HTMLElement}
         */
        function createStatusNameElement(statusName) {
          const element = document.createElement('span');
          element.classList.add('status-name');
          element.textContent = statusName;

          return element;
        }

        /**
         * @param {{current: int, max: int}} value
         * @return {HTMLElement}
         */
        function createValueElement(value) {
          const valueElement = document.createElement('span');
          valueElement.classList.add('value');

          /**
           * @param {string} className
           * @param {int} value
           * @return {HTMLElement}
           */
          function createValueElement(className, value) {
            const element = document.createElement('span');
            element.classList.add(className);
            element.textContent = value.toString();

            if (value < 0) {
              element.classList.add('minus');
            } else if (value === 0) {
              element.classList.add('zero');
            }

            return element;
          }

          valueElement.appendChild(createValueElement('current', value.current));
          valueElement.appendChild(createValueElement('max', value.max));

          return valueElement;
        }

        /**
         * @param {int} currentValue
         * @param {int} maxValue
         * @return {HTMLElement}
         */
        function createGaugeElement(currentValue, maxValue) {
          const ratio = maxValue > 0 ? Math.max(0, Math.min(1, currentValue / maxValue)) : 0;

          const gaugeElement = document.createElement('span');
          gaugeElement.classList.add('gauge');

          const fillElement = document.createElement('span');
          fillElement.classList.add('fill');
          fillElement.style.width = `${ratio * 100}%`;
          gaugeElement.appendChild(fillElement);

          return gaugeElement;
        }

        const li = document.createElement('li');
        li.classList.add('status-item');

        li.dataset.statusName = item.name;
        li.appendChild(createStatusNameElement(item.name));
        li.appendChild(createValueElement(item.value));
        li.appendChild(createGaugeElement(item.value.current, item.value.max));

        return li;
      }

      const ul = document.createElement('ul');
      ul.classList.add('status-list');

      for (const statusItem of statusItems) {
        ul.appendChild(createItemElement(statusItem));
      }

      return ul;
    }

    const unitStatusViewElement = document.createElement('div');
    unitStatusViewElement.classList.add('popup-unit-view');
    unitStatusViewElement.appendChild(createUnitNameElement(unitName));
    unitStatusViewElement.appendChild(createStatusListElement(statusItems));

    return unitStatusViewElement;
  }

  /**
   * @param {HTMLElement} view
   * @param {HTMLElement} referenceElement
   */
  function setupViewPosition(view, referenceElement) {
    const referenceElementRect = referenceElement.getBoundingClientRect();

    view.style.left = `${Math.floor(referenceElementRect.left)}px`;
    view.style.top = `${Math.floor(referenceElementRect.bottom) - 5}px`;

    {
      const viewRect = view.getBoundingClientRect();
      const windowRight = window.innerWidth;
      const windowBottom = window.innerHeight;

      if (viewRect.right > windowRight) {
        viewRect.style.left = `${Math.floor(referenceElementRect.left - (viewRect.width - windowRight))}px`;
      }

      if (viewRect.bottom > windowBottom) {
        viewRect.style.top = `${Math.floor(referenceElementRect.top - viewRect.height + 5)}px`;
      }
    }
  }

  /**
   * @param {HTMLElement} view
   * @param {HTMLElement} referenceElement
   */
  function makeViewBehaviour(view, referenceElement) {
    const onMouseOut = /** @param {MouseEvent} event */event => {
      /**
       * @param {{x: number, y: number}} point
       * @param {DOMRect} rect
       * @return {boolean}
       */
      function pointInRect(point, rect) {
        return rect.left <= point.x && point.x <= rect.right &&
            rect.top <= point.y && point.y <= rect.bottom;
      }

      const point = {x: event.clientX, y: event.clientY};

      if (
          pointInRect(point, view.getBoundingClientRect()) ||
          pointInRect(point, referenceElement.getBoundingClientRect())
      ) {
        return;
      }

      view.dispatchEvent(new Event('close'));
    };

    view.addEventListener(
        'close',
        () => {
          view.removeEventListener('mouseout', onMouseOut);
          referenceElement.removeEventListener('mouseout', onMouseOut);
          view.remove();

          referenceElement.classList.remove('has-view');
        }
    );

    view.addEventListener('mouseout', onMouseOut);
    referenceElement.addEventListener('mouseout', onMouseOut);
  }

  document.querySelector('body').addEventListener(
      'mouseover',
      event => {
        const eventTarget = event.target;

        if (!(eventTarget instanceof HTMLElement)) {
          return;
        }

        const unitReferenceElement = findReferenceElement(eventTarget);

        if (unitReferenceElement == null || unitReferenceElement.classList.contains('has-view')) {
          return;
        }

        document.querySelectorAll('.popup-unit-view').forEach(
            x => x.dispatchEvent(new Event('close'))
        );

        const unitName = getUnitNameByUnitReferenceElement(unitReferenceElement);
        const statusItems = findStatusByUnitName(unitName);

        if (statusItems.length === 0) {
          return;
        }

        unitReferenceElement.classList.add('has-view');

        const unitStatusViewElement = createUnitStatusViewElement(unitName, statusItems);
        document.querySelector('body').appendChild(unitStatusViewElement);

        setupViewPosition(unitStatusViewElement, unitReferenceElement);
        makeViewBehaviour(unitStatusViewElement, unitReferenceElement);
      }
  );
}

// 強調ワード編集 ----------------------------------------
function markNameToggle(){
  if(document.getElementById('mark-name-check').checked){ config.markName = 1; }
  else { config.markName = 0; }
  saveCommonConfig();
}
function markListChange(){
  const obj = document.getElementById('mark-list-value');
  config.markList = obj.value.split("\n");
  saveCommonConfig();
}
function exceptListChange(){
  const obj = document.getElementById('except-list-value');
  config.exceptList = obj.value.split("\n");
  saveCommonConfig();
}
function configMarkSet(){ 
  if(config.markName == 1) { document.getElementById('mark-name-check').checked = true; }
  document.getElementById('mark-list-value').value = config.markList.join("\n");
  autosizeUpdate(document.getElementById('mark-list-value'));
  document.getElementById('except-list-value').value = config.exceptList.join("\n"); 
  autosizeUpdate(document.getElementById('except-list-value'));
}

// タグ挿入 ----------------------------------------
const formCommMain = document.getElementById('form-comm-main');
function tagInsert (e, left, right, caret){
  const target = document.getElementById(e.target.dataset.target);
  let selection = {};
  selection.start = target.selectionStart;
  selection.end   = target.selectionEnd;
  let allText = target.value;
  const selected = allText.slice(selection.start, selection.end);
  const before = allText.slice(0, selection.start);
  const after  = allText.slice(selection.end);
  
  target.value = before + left + selected + right + after;
  target.focus();
  caret ||= 0;
  if(caret > 0){
    target.selectionStart = (before + left + selected).length + caret;
    target.selectionEnd   = (before + left + selected).length + caret;
  }
  else if(caret < 0){
    target.selectionStart = (before + left).length + caret;
    target.selectionEnd   = (before + left).length + caret;
  }
  else {
    target.selectionStart = (before + left).length + caret;
    target.selectionEnd   = (before + left + selected).length + caret;
  }
  autosizeUpdate(formCommMain);
}
document.querySelectorAll('.insert-ruby').forEach(obj => { obj.addEventListener('click', (e)=>{
  tagInsert(e, '<ruby>','<rt></ruby>',4)
}); });
document.querySelectorAll('.insert-em').forEach(obj => { obj.addEventListener('click', (e)=>{
  tagInsert(e, '<em>','</em>')
}); });
document.querySelectorAll('.insert-serif').forEach(obj => { obj.addEventListener('click', (e)=>{
  tagInsert(e, '<mi>','</mi>')
}); });
document.querySelectorAll('.insert-hide').forEach(obj => { obj.addEventListener('click', (e)=>{
  tagInsert(e, '<hide>','</hide>')
}); });
document.querySelectorAll('.insert-bold').forEach(obj => { obj.addEventListener('click', (e)=>{
  tagInsert(e, '<b>','</b>')
}); });
document.querySelectorAll('.insert-oblique').forEach(obj => { obj.addEventListener('click', (e)=>{
  tagInsert(e, '<i>','</i>')
}); });
document.querySelectorAll('.insert-strike').forEach(obj => { obj.addEventListener('click', (e)=>{
  tagInsert(e, '<s>','</s>')
}); });
document.querySelectorAll('.insert-under').forEach(obj => { obj.addEventListener('click', (e)=>{
  tagInsert(e, '<u>','</u>')
}); });
document.querySelectorAll('.insert-color').forEach(obj => { obj.addEventListener('click', (e)=>{
  tagInsert(e, '<c:orange>','</c>',-1)
}); });
document.querySelectorAll('.insert-big').forEach(obj => { obj.addEventListener('click', (e)=>{
  tagInsert(e, '<big>','</big>')
}); });
document.querySelectorAll('.insert-small').forEach(obj => { obj.addEventListener('click', (e)=>{
  tagInsert(e, '<small>','</small>')
}); });
document.querySelectorAll('.insert-horizon').forEach(obj => { obj.addEventListener('click', (e)=>{
  tagInsert(e, '<hr>','')
}); });
document.querySelectorAll('.insert-left').forEach(obj => { obj.addEventListener('click', (e)=>{
  tagInsert(e, '<left>','</left>')
}); });
document.querySelectorAll('.insert-center').forEach(obj => { obj.addEventListener('click', (e)=>{
  tagInsert(e, '<center>','</center>')
}); });
document.querySelectorAll('.insert-right').forEach(obj => { obj.addEventListener('click', (e)=>{
  tagInsert(e, '<right>','</right>')
}); });
document.querySelectorAll('.insert-add-line-spacing').forEach(obj => { obj.addEventListener('click', (e)=>{
  tagInsert(e, '<add-line-spacing>','</add-line-spacing>')
}); });
document.querySelectorAll('.insert-quote').forEach(obj => { obj.addEventListener('click', (e)=>{
  tagInsert(e, '<quoted>','</quoted>')
}); });
document.querySelectorAll('.insert-headline select').forEach(obj => { obj.addEventListener('input', (e)=>{
  const lv = e.target.value;
  if(!lv){ return; }
  tagInsert(e, `<h${lv}>`,`</h${lv}>`)
  e.target.value = '';
}); });

// 音量調節 ----------------------------------------
function configVolumeSet(){
  for (let v of ['bgm','chat','mark','ready']){
    config.volumes[v] ||= localStorage.getItem('volume-'+v) || 100;
    document.getElementById('volume-'+v).value             = config.volumes[v];
    document.getElementById('volume-'+v+'-view').innerHTML = config.volumes[v] + '%';
  }
  config.volumes['master'] ||= 80;
  document.getElementById('volume-master').value          = config.volumes['master'];
  document.getElementById('volume-master-view').innerHTML = config.volumes['master'] + '%';
}
document.querySelectorAll('#config-sound input[type="range"]').forEach(obj => {
  obj.addEventListener('change', e => {
    const obj = e.target;
    const type = obj.dataset.type;
    config.volumes[type] = obj.value;
    document.getElementById(obj.id+'-view').innerHTML = obj.value+'%';
    if(type === 'bgm' || type === 'master') {
      bgmVolumeSet();

      if (audioPreview.src != null && audioPreview.src !== '') {
        // プレビューのボリュームを更新する.
        document.getElementById('bgm-set-volume').dispatchEvent(new Event('input'));
      }
    }
    else if(type !== 'master') {
      const se = new Audio( type == 'chat' ? (config.seType['chat1']||defSeType['chat']) : config.seType[type] );
      se.volume = (obj.value / 100) * (config.volumes['master'] / 100);
      se.currentTime = 0;
      se.play();
    }
    saveCommonConfig();
  });
});

function bgmVolumeSet(){
  const vol = (currentBgm['vol'] / 100) * (config.volumes['bgm'] / 100) * (config.volumes['master'] / 100);
  bgMusic.volume = vol;
  ytPlayer.setVolume(Math.round(vol*100));
}

// 着信SE ----------------------------------------
function seTypeChange(obj,name,num){
  let se;
  if(name === 'chat'){
    config.seType[name+num] = obj.value;
    se = new Audio(config.seType[name+num]);
  }
  else {
    config.seType[name] = obj.value;
    se = new Audio(config.seType[name]);
  }
  se.volume = (config.volumes[name] / 100) * (config.volumes['master'] / 100);
  se.currentTime = 0;
  se.play();
  saveCommonConfig();
}
function configSeTypeSet(){
  Object.keys(config.seType).forEach(key => {
    if(document.getElementById('option-se-'+key)){
      document.getElementById('option-se-'+key).value = config.seType[key] || defSeType[key];
    }
  });
}
// BGM ----------------------------------------
let bgMusic = new Audio(''); 
    bgMusic.loop = true;
let currentBgm = {'url':'','vol':'','title':''};
// Youtubeプレーヤー用意
function setYoutubePlayer(){
  let tag = document.createElement('script');
  tag.src = "https://www.youtube.com/player_api";
  let firstScriptTag = document.getElementsByTagName('script')[0];
  firstScriptTag.parentNode.insertBefore(tag, firstScriptTag);
}
let ytPlayer;
let ytPreview;
function onYouTubePlayerAPIReady() {
  ytPlayer = new YT.Player('bgm-yt-player', {
    height: '180',
    width : '100%',
    playerVars: {
      controls: 0,
    },
    events: {
      'onStateChange': ytPlayerLoop,
      'onReady': ytPlayerReady
    }
  });
  ytPreview = new YT.Player('bgm-yt-preview', {
    height: '110',
    width : '100%',
    playerVars: {
      controls: 1,
    },
    events: {
      'onStateChange': ytPreaviewPlaying,
      'onReady': ytPreviewReady
    }
  });
}
function ytPlayerReady() {
  if(currentBgm['url'].match(/^https:\/\/youtu\.be\/(.+)$/)){
    ytPlayer.cueVideoById(RegExp.$1);
    bgmVolumeSet();
  }
}
function ytPlayerLoop(e) {
  var ytStatus = e.target.getPlayerState();
  if (ytStatus == YT.PlayerState.ENDED) {
    ytPlayer.playVideo();
  }
}
function ytPreviewReady() {
  bgmPreviewVol(100);
}
// BGMオープン
function bgmOpen(){
  const ytpl = document.getElementById('bgm-youtube-area');
  if(currentBgm['url'].match(/^https:\/\/youtu\.be\/(.+)$/)){
    ytpl.style.display = '';
  }
  else { ytpl.style.display = 'none'; }
  document.getElementById('bgm-title').innerHTML = currentBgm['url'] ? `<a class="link" onclick="bgmOpen('bgm-confirm')">${currentBgm['title']}</a>` : '－';
  document.getElementById('bgm-title-view').innerHTML = currentBgm['title'];
  document.getElementById('bgm-volume-view').innerHTML = currentBgm['vol'];
  boxOpen('bgm-confirm');
}
// 新規BGMセット
let beforeBGM;
function bgmSet(){
  if(beforeBGM != currentBgm['url']){
    if(currentBgm['url'].match(/^https:\/\/youtu\.be\/(.+)$/)){
      bgMusic.pause();
      ytPlayer.loadVideoById(RegExp.$1);
      bgMusic.src = '';
    }
    else {
      ytPlayer.pauseVideo()
      ytPlayer.loadVideoById('');
      bgMusic.src = resolveCloudAssetUrl(currentBgm['url']);
      bgMusic.play();
    }
    beforeBGM = currentBgm['url'];
  }
  else {
    if(currentBgm['url'].match(/^https:\/\/youtu\.be\/(.+)$/)){ ytPlayer.playVideo(); }
    else { bgMusic.play(); }
  }
  bgmVolumeSet();
  document.getElementById('bgm-title').innerHTML = currentBgm['url'] ? `<a class="link" onclick="bgmOpen('bgm-confirm')">${currentBgm['title']}</a>` : '－';
}
// 再生
function bgmPlay(){
  bgmSet();
  if(!muteOn){ bgmMute(false) };
}
// 一時停止
function bgmPause(){
  bgMusic.pause()
  ytPlayer.pauseVideo();
  bgmMute(true)
}
// ミュート
function bgmMute(on){
  if(on) {
    bgMusic.muted = true;
    ytPlayer.mute();
  }
  else {
    bgMusic.muted = false;
    ytPlayer.unMute();
  }
}
// プレビュー
const audioPreview = document.getElementById('bgm-set-preview');
const audioPreviewButton = document.getElementById('bgm-set-preview-play');
// URL入力
function bgmPreview(){
  const url = document.getElementById('bgm-set-url').value;
  bgmPreviewPlay(url);
}
audioPreview.addEventListener('durationchange',function(e) {
  audioPreview.currentTime = 0;
  audioTimeUpdate();
});
audioPreview.addEventListener('play',function(e) {
  bgmMute(true);
});
function ytPreaviewPlaying(e) {
  var ytStatus = e.target.getPlayerState();
  if (ytStatus == YT.PlayerState.PLAYING) {
    bgmMute(true);
  }
}
// プリセット／履歴から再生
function bgmInputSet(url, title, volume){
  document.getElementById('bgm-set-url').value    = url;
  document.getElementById('bgm-set-title').value  = title;
  volume = volume || 100;
  document.getElementById('bgm-set-volume').value = volume;
  bgmPreviewVol(volume);
  bgmPreviewPlay(url);
}
// プレビュー再生
function bgmPreviewPlay(url){
  const playerA = document.getElementById('bgm-set-preview-area');
  const playerY = document.getElementById('bgm-yt-preview-area');
  if ( url.match(/^https?:\/\/(?:www\.)?youtube\.com\/watch\?(?:.*?)v=(.+?)(?:&|$)/)
    || url.match(/^https?:\/\/youtu\.be\/(.+)$/)
  ){
    playerA.style.display = 'none';
    playerY.style.display = '';
    audioPreview.pause();
    ytPreview.loadVideoById(RegExp.$1);
  }
  else {
    url = resolveCloudAssetUrl(url);
    console.log(url);
    playerA.style.display = '';
    playerY.style.display = 'none';
    ytPreview.pauseVideo();
    audioPreview.src  = url;
    audioPreview.play();
    audioPreviewButton.classList.add('playing');
  }
}
// プレビューボリューム変更
function bgmPreviewVol(v){
  const vol = ((v || 100) / 100) * (config.volumes['bgm'] / 100) * (config.volumes['master'] / 100)
  audioPreview.volume = vol;
  document.getElementById('bgm-set-volume-text').innerHTML = v;
  ytPreview.setVolume(Math.round(vol*100));
}
// プレビュー再生ボタン
audioPreviewButton.addEventListener('click', () => {
  audioPreviewButton.classList.toggle('playing');
  if(audioPreviewButton.classList.contains('playing')){
    audioPreview.play();
  }
  else {
    audioPreview.pause();
  }
})
// プレビューシークバー
document.getElementById('bgm-set-preview-seekbar').addEventListener("click", (e) => {
  const duration = Math.round(audioPreview.duration);
  if(!isNaN(duration)){
    const mouse = e.pageX;
    const element = document.getElementById('bgm-set-preview-seekbar');
    const rect = element.getBoundingClientRect();
    const position = rect.left + window.pageXOffset;
    const offset = mouse - position;
    const width = rect.right - rect.left;
    audioPreview.currentTime = Math.round(duration * (offset / width));
  }
});
// プレビュー他
audioPreview.addEventListener("timeupdate", (e) => {
  audioTimeUpdate();
});
function audioTimeUpdate (){
  const current = Math.floor(audioPreview.currentTime);
  const duration = Math.round(audioPreview.duration);
  if(!isNaN(duration)){
    document.getElementById('bgm-set-preview-current').innerHTML = playTime(current);
    document.getElementById('bgm-set-preview-duration').innerHTML = playTime(duration);
    const percent = Math.round((audioPreview.currentTime/audioPreview.duration)*1000)/10;
    document.getElementById('bgm-set-preview-seekbar').style.backgroundSize = percent + '%';
  }
}
function playTime(t) {
  let hms = ''
  const h = t / 3600 | 0
  const m = t % 3600 / 60 | 0
  const s = t % 60
  const z2 = (v) => {
    const s = '00' + v
    return s.substr(s.length - 2, 2)
  }
  if(h != 0){
    hms = h + ':' + z2(m) + ':' + z2(s)
  }else if(m != 0){
    hms = z2(m) + ':' + z2(s)
  }else{
    hms = '00:' + z2(s)
  }
  return hms
}
// プレビューを閉じる
function bgmPreviewEnd(){
  audioPreview.pause();
  ytPreview.pauseVideo();
  if(!muteOn){ bgmMute(false); }
}
// 履歴追加
function bgmHistoryUpdate(){
  const area = document.getElementById('bgm-history');
  area.innerHTML = '';
  let sortHistory = [];
  for (let key in bgmHistory){
    const title = bgmHistory[key][0];
    const volume = bgmHistory[key][1];
    sortHistory.push([ key, title, volume ]);
  }
  sortHistory.sort(function(a,b){
    const A = a[1].toUpperCase();
    const B = b[1].toUpperCase();
    if (A < B) { return -1; }
    else if (A > B) { return 1; }
    return 0;
  });
  for (let i in sortHistory){
    const url    = sortHistory[i][0];
    const title  = sortHistory[i][1];
    const volume = sortHistory[i][2];
    let obj = document.createElement('li');
    obj.innerHTML = `${title}`;
    obj.dataset.vol = volume || 100 ;
    obj.addEventListener('click', () => { bgmInputSet(url, title, volume) });
    area.appendChild(obj);

    function escape(text) {
      const dummy = document.createElement('span');
      dummy.textContent = text;
      return dummy.innerHTML.replaceAll('"', '&quot;');
    }
    document.querySelectorAll(`#bgm-preset .track[data-track-full-name="${escape(title)}"]`).forEach(
        node => node.classList.add('exists-in-history')
    );
  }
}
// 背景 ----------------------------------------
function bgPreview(){
  let url = document.getElementById('bg-set-url').value;
  url = resolveCloudAssetUrl(url);
  document.getElementById('bg-set-preview').src = url;
}
function bgHistoryUpdate(){
  const area = document.getElementById('bg-history');
  area.innerHTML = '';
  let sortHistory = [];
  for (let key in bgHistory){
    sortHistory.push([key,bgHistory[key]]);
  }
  sortHistory.sort(function(a,b){
    const A = a[1].toUpperCase();
    const B = b[1].toUpperCase();
    if (A < B) { return -1; }
    else if (A > B) { return 1; }
    return 0;
  });
  for (let i in sortHistory){
    const url   = sortHistory[i][0];
    const title = sortHistory[i][1];
    let obj = document.createElement('li');
    obj.innerHTML = title;
    obj.addEventListener('click', () => { bgInputSet(url, title) });
    area.appendChild(obj);
  }
}
function bgInputSet(url, title, mode = null){
  document.getElementById('bg-set-preview').src = resolveCloudAssetUrl(url);
  document.getElementById('bg-set-url').value = url;
  document.getElementById('bg-set-title').value = title;
  document.getElementsByName('background-fill-mode').forEach(x => x.checked = false);
  const modeButton = document.querySelector(`[name="background-fill-mode"][value="${mode}"]`);
  if (modeButton != null) {
    modeButton.checked = true;
  } else {
    document.querySelector('[name="background-fill-mode"][value="resize"]').checked = true;
  }
}

// 挿絵 ----------------------------------------
function imgPreview(){
  let url = document.getElementById('image-insert-url').value;
  url = resolveCloudAssetUrl(url);
  document.getElementById('image-insert-preview').src = url;
}
function imgView(url){
  document.getElementById('image-box-image').src = url;
  document.getElementById('image-box').showModal();
}

document.getElementById('chat-area').addEventListener("click",(e) => {
  if (e.target.closest('dd img.insert')) {
    imgView(e.target.src)
  }
  if (e.target.closest('dd .chara-image') || e.target.closest('dd .insert.bg')) {
    imgView( e.target.style.backgroundImage.replace(/^url\("?/,'').replace(/"?\)$/,'') );
  }
});

document.getElementById('image-box').addEventListener("click",(e) => {
  document.getElementById('image-box').close();
  document.getElementById('image-box-image').src = '';
});


// キー動作 ----------------------------------------
document.onkeydown = function(e){
  if ((e.ctrlKey && !e.metaKey) || (!e.ctrlKey && e.metaKey)) {
    // 名前↑
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      const obj = document.getElementById("form-name");
      let num = obj.selectedIndex;
      num = (num > 0) ? num-1 : obj.length-1;
      obj.selectedIndex = num;
      nameChange(num);
    }
    // 名前↓
    else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const obj = document.getElementById("form-name");
      let num = obj.selectedIndex;
      num = (num < obj.length-1) ? num+1 : 0;
      obj.selectedIndex = num;
      nameChange(num);
    }
    else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (!e.shiftKey) {
        // タブ←
        moveTabPrevious();
      } else {
        // ひとつ前のユニット
        sheetSelectPreviousUnit();
      }
    }
    // タブ→
    else if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (!e.shiftKey) {
        // タブ←
        moveTabNext();
      } else {
        // ひとつ後のユニット
        sheetSelectNextUnit();
      }
    }
    else if (e.keyCode === 13 && e.target.getAttribute('id') === 'rewrite-comm') {
      e.preventDefault();
      e.target.closest('.comm-area').querySelector('button').dispatchEvent(new Event('click'));
      return;
    }
  }
  // フォーム上のキー動作
  if(e.target.classList.contains('form-comm')){
    // Enterで送信
    if (e.keyCode === 13) { //Mac対策にkeyCodeで判断
      if (e.shiftKey || e.target.dataset.lock === 'memo') {
        // 
      }
      else if (e.target.value.replace(/\r?\n/g, "").length <= 0) {
        e.preventDefault();
      }
      else {
        e.preventDefault();
        // ダイス欄
        if(e.target.parentNode.classList.contains('dice-button')){
          const type = e.target.dataset.lock;
          if(config.subFormBehavior[type] === 'copy'){
            document.getElementById("form-comm-main").value = document.getElementById(e.target.id).value;
            document.getElementById("form-comm-main").focus();
          }
          else if(config.subFormBehavior[type] === 'add'){
            formSubmit("form-comm-main");
            formSubmit(e.target.id, e.target.dataset.paletteTarget);
          }
          else {
            formSubmit(e.target.id, e.target.dataset.paletteTarget);
          }
        }
        // 他
        else { formSubmit(e.target.id, e.target.dataset.paletteTarget); }
      }
    }
    // 前回送信した発言を取得
    else if (e.key === 'ArrowUp') {
      if(!e.target.value && beforeComm[e.target.id] && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        e.target.value = beforeComm[e.target.id];
        autosizeUpdate(e.target);
      }
    }
  }
}

function statusListSave(){
  roomConfig.statusList = Array.from(document.getElementById('status-body').children).map(obj => obj.dataset.name );
  saveRoomConfig();
}

function makeTooltip(node, textSelector) {
  const classNameOfInner = 'inner';
  const classNameToHide = 'hidden';

  function createTooltipNode() {
    const innerElement = document.createElement('div');
    innerElement.classList.add(classNameOfInner);

    const outerElement = document.createElement('div');
    outerElement.classList.add('old-tooltip', classNameToHide);
    outerElement.append(innerElement);

    return outerElement;
  }

  function updateTooltipNode(tooltipNode, textSelector, leftPosition, topPosition) {
    tooltipNode.querySelector(`.${classNameOfInner}`).textContent = textSelector(node) ?? '';
    tooltipNode.style.left = `${leftPosition}px`;
    tooltipNode.style.top = `${topPosition}px`;

    const bounds = tooltipNode.getBoundingClientRect();
    if (bounds.right > window.innerWidth) {
      tooltipNode.style.left = `${leftPosition - (bounds.right - window.innerWidth)}px`;
    }
  }

  const tooltipNode = createTooltipNode();
  node.append(tooltipNode);

  node.addEventListener(
      'mouseenter',
      () => {
        const bounds = node.getBoundingClientRect();
        tooltipNode.classList.remove(classNameToHide);
        updateTooltipNode(
            tooltipNode,
            textSelector,
            bounds.x + node.clientWidth,
            bounds.y + node.clientHeight / 2
        );
      }
  );

  node.addEventListener('mouseleave', () => tooltipNode.classList.add(classNameToHide));
}

//  ----------------------------------------
function gameChange(game){
  document.getElementById('config-room-bcdice-options').style.display = (game == 'bcdice') ? 'block' : 'none';
  const status = document.getElementById('config-room-status');
  if     (game == 'sw2'){ status.value = 'HP　MP　防護'; }
  else if(game == 'dx3'){ status.value = 'HP　侵蝕　行動'; }
  else                  { status.value = 'HP　MP　他'; }
}

// ソート ----------------------------------------
const sortableStatus = new Sortable(document.getElementById('status-body'), {
  handle: "dt[onclick]",
  animation: 200,
  onUpdate: function (evt) { statusListSave(); },
});
const sortableMemo = new Sortable(document.getElementById('memo-list'), {
  animation: 200,
});

// ヘルプ内検索 ----------------------------------------
(function(){
  const helpWindow = document.getElementById('help-window');
  const searchTextField = helpWindow.querySelector('.search-form input[type="text"]');
  const buttonToClear = helpWindow.querySelector('.search-form button.to-clear');

  const normalizeText = (function () {
    const cache = {};
    return function normalizeText(text) {
      if (text in cache) {
        return cache[text];
      }
      const normalized = toHalfWidth(text).toLowerCase();
      cache[text] = normalized;
      return normalized;
    };
  })();

  searchTextField.addEventListener(
    'input',
    function () {
      const searchText = normalizeText(searchTextField.value);
      
      const searchModeClassName = 'search-mode';
      if (searchText === '') {
        helpWindow.classList.remove(searchModeClassName);
        return;
      }
      helpWindow.classList.add(searchModeClassName);

      const searchMatchingClassName = 'search-matched';
      const searchMatchingContainerClassName = 'contains-search-matched';
      
      helpWindow.querySelectorAll(`.box-body .${searchMatchingClassName}`).forEach(obj => {
        obj.classList.remove(searchMatchingClassName);
      });
      helpWindow.querySelectorAll(`.box-body .${searchMatchingContainerClassName}`).forEach(obj => {
        obj.classList.remove(searchMatchingContainerClassName);
      });

      const excludeContainerNodeTypes = ['THEAD', 'TBODY', 'TFOOT', 'TR', 'UL', 'OL', 'DL'];
      helpWindow.querySelectorAll('.box-body details').forEach(details => {
        details.querySelectorAll('summary, p, th, td, dt, dd, h3, h4, h5, h6').forEach(
          function (node) {
            const nodeText = normalizeText(node.textContent);

            if (!nodeText.includes(searchText)) {
              return;
            }

            node.classList.add(searchMatchingClassName);
                
            {
              let current = node.parentNode;
              while (
                  !current.classList.contains('box-body') &&
                  !current.classList.contains(searchMatchingClassName) &&
                  !current.classList.contains(searchMatchingContainerClassName)
              ) {
                if (!excludeContainerNodeTypes.includes(current.nodeName)) {
                  current.classList.add(searchMatchingContainerClassName);
                  if (current.nodeName === 'DETAILS') {
                    current.setAttribute('open', '');
                  }
                }
                current = current.parentNode;
              }
            }
          }
        );
      });
    }
  );

  buttonToClear.addEventListener(
    'click',
    function () {
      searchTextField.value = "";
      searchTextField.dispatchEvent(new Event('input'));
    }
  );
})();

// フロートボックス・ドラッグ移動 ----------------------------------------
document.querySelectorAll('.float-box > h2').forEach(obj => makeDraggable(obj));
function makeDraggable(obj) {
  const box = obj.parentNode;
  let initX, initY, firstX, firstY;
  obj.addEventListener('mousedown', function(e) {
    e.preventDefault();
    initX = box.offsetLeft;
    initY = box.offsetTop;
    firstX = e.pageX;
    firstY = e.pageY;
  
    window.addEventListener('mousemove', dragIt, false);
  
    window.addEventListener('mouseup', function() {
      window.removeEventListener('mousemove', dragIt, false);
    }, false);
  
  }, false);

  obj.addEventListener('touchstart', function(e) {
  
    e.preventDefault();
    initX = box.offsetLeft;
    initY = box.offsetTop;
    let touch = e.touches;
    firstX = touch[0].pageX;
    firstY = touch[0].pageY;
  
    window.addEventListener('touchmove', swipeIt, false);
  
    window.addEventListener('touchend', function(e) {
      e.preventDefault();
      window.removeEventListener('touchmove', swipeIt, false);
    }, false);
  
  }, false);
  
  function dragIt(e) {
    box.style.left = initX+e.pageX-firstX + 'px';
    box.style.top = initY+e.pageY-firstY + 'px';
    box.style.bottom = 'auto';
    box.style.right = 'auto';
  }

  function swipeIt(e) {
    const contact = e.touches;
    box.style.left = initX+contact[0].pageX-firstX + 'px';
    box.style.top = initY+contact[0].pageY-firstY + 'px';
    box.style.bottom = 'auto';
    box.style.right = 'auto';
  }
}

// スマホ用 ----------------------------------------
window.addEventListener('resize', () => {
  if(window.matchMedia('(max-width:600px)').matches){
    scrollBottom(mainTab);
  }
});


// ツールチップ ----------------------------------------
function tooltipHover(event){
  const obj = event.target.classList.contains('tooltip') ? event.target : event.target.closest('.tooltip');
  const child = obj.querySelector('.tooltip-text');

  let left = event.clientX - child.offsetWidth / 2;
  if(left < 1){ left = 1 }
  child.style.top = `calc(${event.clientY - child.offsetHeight}px - 1.5em)`;
  child.style.left = (left) + 'px';

  if (child.getBoundingClientRect().right > window.innerWidth) {
    child.style.left = Math.max((left - (child.getBoundingClientRect().right - window.innerWidth)), 1) + 'px';
  }
}








