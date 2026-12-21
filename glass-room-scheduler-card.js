class GlassRoomSchedulerCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._config = {};
    this._hass = null;
    this._draft = null;
    this._renderedHash = '';
    this._activeFilter = 'all';
    this._timer = null;
    this._modalOverlay = null;
  }

  connectedCallback() {
    if (!this._timer) {
      this._timer = setInterval(() => {
        if (this._hass && !this._draft) {
          this._render();
        }
      }, 30000);
    }
  }

  disconnectedCallback() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }

  setConfig(config) {
    this._config = {
      title: config.title || 'Raum-Schaltuhren',
      include: Array.isArray(config.include) ? config.include : ['cover', 'light', 'switch', 'climate', 'number', 'input_number', 'scene', 'script', 'fan', 'select', 'input_select', 'media_player'],
      exclude: config.exclude || [],
      transparent: config.transparent || false,
      height: config.height || '624px',
      accent_color: config.accent_color || '#0A84FF',
      tag: (config.tag || '').trim().toLowerCase(),
      show_header_toggle: config.show_header_toggle || false,
      ...config
    };
    this._renderedHash = '';
    this._render();
  }

  static getConfigElement() {
    return document.createElement('glass-room-scheduler-card-editor');
  }

  static getStubConfig() {
    return {
      title: 'Raum-Schaltuhren',
      height: 'auto',
      transparent: false,
      accent_color: '#0A84FF',
      show_header_toggle: false
    };
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._config || this._draft) return;

    const schedules = this._getSchedules();
    const hash = 'room-render:' + schedules.map(s => `${s.entity_id}:${s.state}:${s.attributes.friendly_name}:${JSON.stringify(s.attributes.tags)}:${JSON.stringify(s.attributes.weekdays)}:${JSON.stringify(s.attributes.timeslots)}:${s.attributes.next_trigger}`).join('|');

    if (hash !== this._renderedHash || !this.shadowRoot.innerHTML) {
      this._renderedHash = hash;
      this._render();
    }
  }


  _matchesFilter(entityId) {
    const domain = entityId.split('.')[0];
    const inc = this._config.include;
    const exc = this._config.exclude;

    const isExcluded = exc.some(pattern => this._wildcardMatch(entityId, pattern) || domain === pattern);
    if (isExcluded) return false;

    if (!inc || inc.length === 0) return true;
    return inc.some(pattern => this._wildcardMatch(entityId, pattern) || domain === pattern);
  }

  _wildcardMatch(str, pattern) {
    if (!pattern.includes('*')) return str === pattern;
    const regex = new RegExp('^' + pattern.split('*').map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
    return regex.test(str);
  }

  _getSchedules() {
    if (!this._hass) return [];
    const cardTag = (this._config.tag || '').trim().toLowerCase();
    return Object.values(this._hass.states)
      .filter(stateObj => {
        if (!stateObj.entity_id.startsWith('switch.schedule_')) return false;
        const rawTags = stateObj.attributes.tags;
        const allRawTags = Array.isArray(rawTags)
          ? rawTags.map(t => String(t).trim())
          : (rawTags ? [String(rawTags).trim()] : []);
        const isRoomSchedule = allRawTags.some(t => t.toLowerCase() === '_room');
        if (!isRoomSchedule) return false;

        const schedTags = allRawTags
          .filter(t => !t.startsWith('_lbl:') && !t.startsWith('_ents:') && !t.startsWith('_ord:') && t.toLowerCase() !== '_room')
          .map(t => t.toLowerCase());

        if (cardTag && !schedTags.includes(cardTag)) return false;
        if (!cardTag && schedTags.length > 0) return false;

        const entities = stateObj.attributes.entities || [];
        if (entities.length === 0) return true;
        return entities.some(e => this._matchesFilter(e));
      })
      .sort((a, b) => (a.attributes.friendly_name || a.entity_id).localeCompare(b.attributes.friendly_name || b.entity_id));
  }


  _getTargetEntities() {
    if (!this._hass) return [];
    return Object.values(this._hass.states)
      .filter(s => !s.entity_id.startsWith('switch.schedule_') && this._matchesFilter(s.entity_id))
      .sort((a, b) => (a.attributes.friendly_name || a.entity_id).localeCompare(b.attributes.friendly_name || b.entity_id));
  }
  _parseSchedule(stateObj) {
    const attr = stateObj.attributes || {};
    const rawSlots = Array.isArray(attr.timeslots) ? attr.timeslots : [];
    const rawActions = Array.isArray(attr.actions) ? attr.actions : [];
    const attrEntities = Array.isArray(attr.entities) ? attr.entities : [];
    const weekdays = attr.weekdays || ['daily'];
    const activeDays = this._weekdaysToArray(weekdays);
    const defaultTarget = attrEntities[0] || '';

    let planSlots = [];
    if (rawSlots.length > 0) {
      let i = 0;
      while (i < rawSlots.length) {
        const s = rawSlots[i];
        const rawS = typeof s === 'string' ? s.split(' - ')[0].trim() : String(s?.start || '');
        const rawE = typeof s === 'string' ? (s.split(' - ')[1] || '').trim() : String(s?.stop || '');

        let slotActs = [];
        if (typeof s === 'object' && s !== null && Array.isArray(s.actions) && s.actions.length > 0) {
          slotActs = s.actions;
        } else if (rawSlots.length === 1 && rawActions.length > 1) {
          slotActs = rawActions.flat();
        } else if (rawActions[i]) {
          slotActs = Array.isArray(rawActions[i]) ? rawActions[i] : [rawActions[i]];
        } else if (rawActions[0]) {
          slotActs = [rawActions[0]];
        }

        const firstAct = slotActs[0] || {};
        const slotEntities = Array.from(new Set(
          slotActs.flatMap(a => {
            const rawEnt = a?.entity_id || a?.entity;
            return Array.isArray(rawEnt) ? rawEnt : (rawEnt ? [rawEnt] : []);
          }).filter(Boolean)
        ));
        if (slotEntities.length === 0) {
          const srvDomain = String(firstAct.service || '').split('.')[0];
          const sameDomainActsCount = rawActions.filter(a => String(a?.service || '').split('.')[0] === srvDomain).length;
          const matchingDomainEnts = srvDomain
            ? attrEntities.filter(e => e.startsWith(`${srvDomain}.`))
            : [];
          if (matchingDomainEnts.length > 0 && sameDomainActsCount <= 1) {
            slotEntities.push(...matchingDomainEnts);
          } else if (matchingDomainEnts.length > 0) {
            const sameDomIdx = rawActions
              .slice(0, i)
              .filter(a => String(a?.service || '').split('.')[0] === srvDomain).length;
            if (matchingDomainEnts[sameDomIdx]) slotEntities.push(matchingDomainEnts[sameDomIdx]);
            else slotEntities.push(matchingDomainEnts[0]);
          } else if (attrEntities[i]) {
            slotEntities.push(attrEntities[i]);
          } else if (defaultTarget) {
            slotEntities.push(defaultTarget);
          }
        }



        const lowerS = rawS.toLowerCase();
        const isSun = lowerS.includes('sunrise') || lowerS.includes('sunset');
        const hasStop = Boolean(rawE && rawE !== rawS);

        if (isSun) {
          const slotType = lowerS.includes('sunrise') ? 'sunrise' : 'sunset';
          const sunOffset = this._parseOffsetMinutes(lowerS);
          let limitEnabled = false;
          let limitType = slotType === 'sunset' ? 'latest' : 'earliest';
          let limitTime = slotType === 'sunset' ? '21:30' : '07:00';

          const nextS = rawSlots[i + 1];
          if (nextS && typeof nextS === 'object' && Array.isArray(nextS.conditions) && nextS.conditions.length > 0 && typeof s === 'object' && Array.isArray(s.conditions) && s.conditions.length > 0) {
            const nextStart = String(nextS.start || '');
            if (/^\d{1,2}:\d{2}/.test(nextStart)) {
              limitEnabled = true;
              limitTime = nextStart.slice(0, 5);
              const condState = s.conditions[0]?.state || '';
              if (slotType === 'sunrise') {
                limitType = (condState === 'below_horizon') ? 'latest' : 'earliest';
              } else {
                limitType = (condState === 'above_horizon') ? 'earliest' : 'latest';
              }
              i += 1;
            }
          }
          planSlots.push({
            slotType,
            start: '07:00',
            stop: '16:00',
            useStop: false,
            sunOffset,
            limitEnabled,
            limitType,
            limitTime,
            targetEntity: slotEntities[0] || '',
            targetEntities: slotEntities,
            service: firstAct.service || '',
            serviceData: firstAct.service_data || firstAct.data || {}
          });
        } else {
          const start = /^\d{1,2}:\d{2}/.test(rawS) ? rawS.slice(0, 5) : '07:00';
          const stop = /^\d{1,2}:\d{2}/.test(rawE) ? rawE.slice(0, 5) : '16:00';
          planSlots.push({
            slotType: 'fixed',
            start,
            stop,
            useStop: hasStop,
            sunOffset: 0,
            limitEnabled: false,
            limitType: 'earliest',
            limitTime: '07:00',
            targetEntity: slotEntities[0] || '',
            targetEntities: slotEntities,
            service: firstAct.service || '',
            serviceData: firstAct.service_data || firstAct.data || {}
          });
        }
        i += 1;
      }

      // Gleiche aufeinanderfolgende Zeiten & Aktionen (Multi-Geräte-Bündel) wieder zusammenfassen
      const mergedSlots = [];
      planSlots.forEach(sl => {
        const prev = mergedSlots[mergedSlots.length - 1];
        const sameTiming = prev
          && prev.slotType === sl.slotType
          && prev.start === sl.start
          && prev.stop === sl.stop
          && prev.useStop === sl.useStop
          && prev.sunOffset === sl.sunOffset
          && prev.limitEnabled === sl.limitEnabled
          && prev.limitType === sl.limitType
          && prev.limitTime === sl.limitTime;
        const sameAction = prev
          && prev.service === sl.service
          && JSON.stringify(prev.serviceData || {}) === JSON.stringify(sl.serviceData || {});
        if (sameTiming && sameAction) {
          prev.targetEntities = Array.from(new Set([...(prev.targetEntities || []), ...(sl.targetEntities || [])]));
        } else {
          mergedSlots.push(sl);
        }
      });
      planSlots = mergedSlots;
    }

    const allEntities = Array.from(new Set([

      ...planSlots.flatMap(sl => sl.targetEntities || []),
      ...(Array.isArray(attr.entities) ? attr.entities : [])
    ]));

    const rawTagsArr = Array.isArray(attr.tags) ? attr.tags : (attr.tags ? [String(attr.tags)] : []);
    const makeSlotSig = (sl) => {
      const t = sl.slotType === 'sunrise'
        ? `sr${sl.sunOffset || 0}`
        : (sl.slotType === 'sunset' ? `ss${sl.sunOffset || 0}` : String(sl.start || '00:00'));
      const actions = this._getActionsForEntity(sl.targetEntity);
      const actObj = actions.find(a => a.id === sl.actionId) || actions[0];
      const realSrv = actObj?.service || sl.service || sl.actionId || '';
      const srv = String(realSrv).split('.').pop().toLowerCase();
      return `${t}+${srv}`.toLowerCase();
    };


    const parsedSigCounts = {};
    planSlots.forEach(sl => {
      const base = makeSlotSig(sl);
      const occ = parsedSigCounts[base] || 0;
      parsedSigCounts[base] = occ + 1;
      sl._sig = `${base}#${occ}`;
    });

    const ordTagRaw = rawTagsArr.map(String).find(t => t.startsWith('_ord:'));
    if (ordTagRaw && planSlots.length > 1) {
      const desiredSigs = ordTagRaw.slice(5).split('|').map(x => x.trim().toLowerCase());
      const reordered = [];
      const remaining = [...planSlots];
      desiredSigs.forEach(sig => {
        const matchIdx = remaining.findIndex(sl => sl._sig === sig);
        if (matchIdx > -1) {
          reordered.push(remaining.splice(matchIdx, 1)[0]);
        }
      });
      planSlots = [...reordered, ...remaining];
    }

    const customLabels = {};
    const customSlotEntities = {};
    rawTagsArr.forEach(t => {
      const s = String(t);
      if (s.startsWith('_lbl:')) {
        const rest = s.slice(5);
        const firstColon = rest.indexOf(':');
        const secondColon = firstColon > -1 ? rest.indexOf(':', firstColon + 1) : -1;
        // Unterstützt sowohl neues Format _lbl:sig:Name als auch altes _lbl:0:Name
        if (secondColon > -1 && rest.includes('+')) {
          const sig = rest.slice(0, secondColon).toLowerCase();
          const labelVal = rest.slice(secondColon + 1);
          const targetIdx = planSlots.findIndex(sl => sl._sig === sig);
          if (targetIdx > -1) customLabels[targetIdx] = labelVal;
        } else if (firstColon > -1) {
          const idxNum = parseInt(rest.slice(0, firstColon), 10);
          if (!isNaN(idxNum)) customLabels[idxNum] = rest.slice(firstColon + 1);
        }
      } else if (s.startsWith('_ents:')) {
        const rest = s.slice(6);
        const firstColon = rest.indexOf(':');
        const secondColon = firstColon > -1 ? rest.indexOf(':', firstColon + 1) : -1;
        if (secondColon > -1 && rest.includes('+')) {
          const sig = rest.slice(0, secondColon).toLowerCase();
          const list = rest.slice(secondColon + 1).split(',').map(x => x.trim()).filter(Boolean);
          const targetIdx = planSlots.findIndex(sl => sl._sig === sig);
          if (targetIdx > -1 && list.length > 0) customSlotEntities[targetIdx] = list;
        } else if (firstColon > -1) {
          const idxNum = parseInt(rest.slice(0, firstColon), 10);
          const list = rest.slice(firstColon + 1).split(',').map(x => x.trim()).filter(Boolean);
          if (!isNaN(idxNum) && list.length > 0) customSlotEntities[idxNum] = list;
        }
      }
    });

    planSlots.forEach((sl, idx) => {
      if (customSlotEntities[idx] && customSlotEntities[idx].length > 0) {
        sl.targetEntity = customSlotEntities[idx][0];
        sl.targetEntities = [...customSlotEntities[idx]];
      }
    });

    return {

      entity_id: stateObj.entity_id,
      name: (attr.friendly_name || stateObj.entity_id.replace('switch.schedule_', '')).replace(/^Scheduler\s+/i, ''),
      enabled: stateObj.state === 'on' || stateObj.state === 'triggered',
      isTriggered: stateObj.state === 'triggered',
      repeatType: attr.repeat_type || 'repeat',
      activeDays,
      allEntities,
      planSlots,
      customLabels,
      nextTrigger: attr.next_trigger || null
    };
  }

  _parseOffsetMinutes(str) {
    const match = str.match(/([+-])(\d{2}):(\d{2})/);
    if (!match) return 0;
    const sign = match[1] === '-' ? -1 : 1;
    const mins = parseInt(match[2], 10) * 60 + parseInt(match[3], 10);
    return sign * mins;
  }

  _formatSunTimeString(mode, offsetMins) {
    const sign = offsetMins < 0 ? '-' : '+';
    const abs = Math.abs(offsetMins);
    const hh = String(Math.floor(abs / 60)).padStart(2, '0');
    const mm = String(abs % 60).padStart(2, '0');
    return `${mode}${sign}${hh}:${mm}:00`;
  }

  _weekdaysToArray(weekdays) {
    const list = Array.isArray(weekdays) ? weekdays : [String(weekdays || 'daily')];
    if (list.includes('daily')) return [true, true, true, true, true, true, true];
    if (list.includes('workday') || list.includes('workdays')) return [true, true, true, true, true, false, false];
    if (list.includes('weekend')) return [false, false, false, false, false, true, true];
    const codes = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
    return codes.map(c => list.includes(c));
  }

  _arrayToWeekdays(arr) {
    const codes = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
    const selected = codes.filter((_, i) => arr[i]);
    if (selected.length === 7) return ['daily'];
    if (selected.length === 5 && arr[0] && arr[1] && arr[2] && arr[3] && arr[4]) return ['workday'];
    if (selected.length === 2 && arr[5] && arr[6]) return ['weekend'];
    return selected.length > 0 ? selected : ['daily'];
  }

  _formatSingleActionShort(entityId, service, serviceData, extraCount = 0, customName = '') {

    const targetState = this._hass?.states[entityId];
    const baseName = (customName && customName.trim())
      ? customName.trim()
      : (targetState?.attributes?.friendly_name || entityId || 'Gerät');
    const targetName = extraCount > 0 ? `${baseName} (+${extraCount})` : baseName;
    const srv = (service || '').split('.').pop();
    const d = serviceData || {};

    let actionText = srv;
    if (srv === 'open_cover') actionText = 'Öffnen';
    else if (srv === 'close_cover') actionText = 'Schließen';
    else if (srv === 'stop_cover') actionText = 'Stopp';
    else if (srv === 'set_cover_position') actionText = `${d.position ?? ''}%`;
    else if (srv === 'set_cover_tilt_position') actionText = `Lamelle ${d.tilt_position ?? ''}%`;
    else if (srv === 'turn_on') actionText = d.brightness_pct ? `Ein (${d.brightness_pct}%)` : 'Ein';
    else if (srv === 'turn_off') actionText = 'Aus';
    else if (srv === 'set_temperature') actionText = `${d.temperature ?? ''} °C`;
    else if (srv === 'set_hvac_mode') actionText = `${d.hvac_mode ?? ''}`;
    else if (srv === 'set_value') actionText = `${d.value ?? ''}`;
    else if (srv === 'select_option') actionText = `${d.option ?? ''}`;
    else if (srv === 'set_percentage') actionText = `${d.percentage ?? ''}%`;
    else if (srv === 'media_play') actionText = 'Play';
    else if (srv === 'media_pause') actionText = 'Pause';
    else if (srv === 'media_stop') actionText = 'Stopp';
    else if ((entityId || '').startsWith('scene.')) actionText = 'Szene';
    else if ((entityId || '').startsWith('script.')) actionText = 'Skript';

    return `${targetName} → ${actionText}`;
  }
  _getRoomActionLines(parsed) {
    const slots = parsed.planSlots || [];
    if (slots.length === 0) {
      return { header: 'Keine Schaltpunkte', lines: [] };
    }
    const header = slots.length === 1 ? '1 Schaltpunkt' : `${slots.length} Schaltpunkte`;
    const savedLabels = parsed.customLabels || {};
    const lines = [];


    slots.forEach((sl, sIdx) => {
      let timeStr = sl.start;
      if (sl.slotType === 'sunrise') {
        const off = sl.sunOffset || 0;
        timeStr = off === 0 ? '🌅 Aufgang' : `🌅 ${off > 0 ? '+' : ''}${off}m`;
      } else if (sl.slotType === 'sunset') {
        const off = sl.sunOffset || 0;
        timeStr = off === 0 ? '🌇 Untergang' : `🌇 ${off > 0 ? '+' : ''}${off}m`;
      } else if (sl.useStop && sl.stop) {
        timeStr = `${sl.start}–${sl.stop}`;
      }

      const ents = (Array.isArray(sl.targetEntities) && sl.targetEntities.length > 0)
        ? sl.targetEntities
        : (sl.targetEntity ? [sl.targetEntity] : []);

      const cName = savedLabels[sIdx] || '';
      ents.forEach((entId, eIdx) => {
        lines.push({
          time: timeStr,
          text: this._formatSingleActionShort(entId, sl.service, sl.serviceData, 0, eIdx === 0 ? cName : '')
        });
      });
    });



    return { header, lines };
  }


  _formatNextTrigger(parsed) {
    if (!parsed.enabled) return 'Deaktiviert';
    if (parsed.isTriggered) return '⏱ Wird ausgeführt...';
    if (!parsed.nextTrigger) return '';
    const dt = new Date(parsed.nextTrigger);
    if (isNaN(dt.getTime())) return '';

    const now = new Date();
    const diffMs = dt - now;
    if (diffMs < 0) return '';

    const totalMins = Math.max(1, Math.round(diffMs / 60000));
    const daysDiffTotal = Math.floor(totalMins / 1440);
    const hours = Math.floor((totalMins % 1440) / 60);
    const mins = totalMins % 60;

    let relStr = '';
    if (daysDiffTotal >= 1) {
      relStr = `in ${daysDiffTotal} ${daysDiffTotal === 1 ? 'Tag' : 'Tagen'}${hours > 0 ? ` ${hours} Std.` : ''}`;
    } else if (hours >= 1) {
      relStr = `in ${hours} Std.${mins > 0 ? ` ${mins} Min.` : ''}`;
    } else {
      relStr = `in ${mins} Min.`;
    }

    const timeStr = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const targetDay = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
    const dayDiff = Math.round((targetDay - today) / 86400000);

    let whenStr = '';
    if (dayDiff === 0) whenStr = `Heute um ${timeStr}`;
    else if (dayDiff === 1) whenStr = `Morgen um ${timeStr}`;
    else {
      const days = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
      whenStr = `${days[dt.getDay()]} um ${timeStr}`;
    }

    return `⏱ ${whenStr} (${relStr})`;
  }
  _getActionsForEntity(entityId) {
    if (!entityId) return [];
    const domain = entityId.split('.')[0];
    if (domain === 'cover') {
      const st = this._hass?.states[entityId];
      const features = st?.attributes?.supported_features ?? 15;
      const list = [];
      if (features & 1) list.push({ id: 'cover.open_cover', label: 'Öffnen', param: null });
      if (features & 2) list.push({ id: 'cover.close_cover', label: 'Schließen', param: null });
      if (features & 4) list.push({ id: 'cover.set_cover_position', label: 'Position (%)', param: 'position', min: 0, max: 100, step: 5, default: 50, unit: '%' });
      if (features & 128) list.push({ id: 'cover.set_cover_tilt_position', label: 'Lamelle (%)', param: 'tilt_position', min: 0, max: 100, step: 5, default: 50, unit: '%' });
      return list.length > 0 ? list : [
        { id: 'cover.open_cover', label: 'Öffnen', param: null },
        { id: 'cover.close_cover', label: 'Schließen', param: null }
      ];
    }
    if (domain === 'light') {
      const st = this._hass?.states[entityId];
      const modes = st?.attributes?.supported_color_modes || [];
      const canDim = Array.isArray(modes) && modes.some(m => m !== 'onoff');
      return [
        canDim
          ? { id: 'light.turn_on', label: 'Einschalten', param: 'brightness_pct', min: 5, max: 100, step: 5, default: 100, unit: '%', optional: true }
          : { id: 'light.turn_on', label: 'Einschalten', param: null },
        { id: 'light.turn_off', label: 'Ausschalten', param: null }
      ];
    }
    if (domain === 'switch') {
      return [
        { id: 'switch.turn_on', label: 'Einschalten', param: null },
        { id: 'switch.turn_off', label: 'Ausschalten', param: null }
      ];
    }
    if (domain === 'climate') {
      const st = this._hass?.states[entityId];
      const attr = st?.attributes || {};
      const features = attr.supported_features ?? 1;
      const hvacModes = Array.isArray(attr.hvac_modes) ? attr.hvac_modes : ['heat', 'off'];
      const modeLabels = {
        heat: 'Heizen',
        cool: 'Kühlen',
        heat_cool: 'Heizen / Kühlen',
        auto: 'Automatik',
        dry: 'Entfeuchten',
        fan_only: 'Nur Lüfter',
        off: 'Ausschalten'
      };
      const list = [];
      if (features & 1) {
        const minT = attr.min_temp ?? 5;
        const maxT = attr.max_temp ?? 30;
        const stepT = attr.target_temp_step ?? 0.5;
        const curT = Number(attr.temperature) || 21;
        const defT = Math.min(maxT, Math.max(minT, curT));
        list.push({ id: 'climate.set_temperature', label: 'Soll-Temperatur (°C)', param: 'temperature', min: minT, max: maxT, step: stepT, default: defT, unit: '°C' });
      }
      hvacModes.forEach(m => {
        if (modeLabels[m]) {
          list.push({ id: `climate.set_hvac_mode_${m}`, label: modeLabels[m], service: 'climate.set_hvac_mode', fixedData: { hvac_mode: m } });
        }
      });
      return list;
    }

    if (domain === 'number' || domain === 'input_number') {
      const st = this._hass?.states[entityId];
      return [
        {
          id: `${domain}.set_value`,
          label: 'Sollwert setzen',
          param: 'value',
          min: st?.attributes?.min ?? 0,
          max: st?.attributes?.max ?? 100,
          step: st?.attributes?.step ?? 1,
          default: parseFloat(st?.state) || 0,
          unit: st?.attributes?.unit_of_measurement || ''
        }
      ];
    }
    if (domain === 'scene') return [{ id: 'scene.turn_on', label: 'Szene aktivieren', param: null }];
    if (domain === 'script') return [{ id: 'script.turn_on', label: 'Skript starten', param: null }];
    if (domain === 'fan') {
      return [
        { id: 'fan.turn_on', label: 'Einschalten', param: null },
        { id: 'fan.turn_off', label: 'Ausschalten', param: null },
        { id: 'fan.set_percentage', label: 'Lüfterstufe (%)', param: 'percentage', min: 10, max: 100, step: 10, default: 50, unit: '%' }
      ];
    }
    if (domain === 'select' || domain === 'input_select') {
      const st = this._hass?.states[entityId];
      const opts = st?.attributes?.options || [];
      return opts.map(opt => ({
        id: `${domain}.select_option_${opt}`,
        label: opt,
        service: `${domain}.select_option`,
        fixedData: { option: opt }
      }));
    }
    if (domain === 'media_player') {
      return [
        { id: 'media_player.media_play', label: 'Abspielen / Play', param: null },
        { id: 'media_player.media_pause', label: 'Pause', param: null },
        { id: 'media_player.turn_off', label: 'Ausschalten', param: null }
      ];
    }
    return [{ id: 'homeassistant.turn_on', label: 'Einschalten', param: null }];
  }

  _openEditor(stateObj = null) {
    const targets = this._getTargetEntities();
    const defaultTarget = targets[0]?.entity_id || '';
    const matchAct = (entId, srv, sData) => {
      const actions = this._getActionsForEntity(entId);
      let m = actions.find(a => (a.service || a.id) === srv);
      if (srv === 'climate.set_hvac_mode' && sData?.hvac_mode) {
        m = actions.find(a => a.fixedData?.hvac_mode === sData.hvac_mode) || m;
      }
      if (srv?.endsWith('.select_option') && sData?.option) {
        m = actions.find(a => a.fixedData?.option === sData.option) || m;
      }
      if (!m && actions.length > 0) m = actions[0];
      const pVal = m?.param ? (sData?.[m.param] ?? m.default) : null;
      return { actionId: m?.id || '', paramValue: pVal };
    };

    if (stateObj) {
      const parsed = this._parseSchedule(stateObj);
      const savedLabels = parsed.customLabels || {};
      const draftPlanSlots = (parsed.planSlots || []).map((sl, sIdx) => {
        const entId = sl.targetEntity || defaultTarget;
        const m = matchAct(entId, sl.service, sl.serviceData);
        return {
          slotType: sl.slotType || 'fixed',
          start: sl.start || '07:00',
          stop: sl.stop || '16:00',
          useStop: Boolean(sl.useStop),
          sunOffset: sl.sunOffset || 0,
          limitEnabled: sl.limitEnabled || false,
          limitType: sl.limitType || 'earliest',
          limitTime: sl.limitTime || '07:00',
          customName: savedLabels[sIdx] || '',
          targetEntity: entId,
          targetEntities: Array.isArray(sl.targetEntities) && sl.targetEntities.length > 0 ? [...sl.targetEntities] : (entId ? [entId] : []),
          actionId: m.actionId,
          paramValue: m.paramValue
        };
      });

      if (draftPlanSlots.length === 0) {
        const firstAct = this._getActionsForEntity(defaultTarget)[0] || {};
        draftPlanSlots.push({
          slotType: 'fixed', start: '07:00', stop: '16:00', useStop: false,
          sunOffset: 0, limitEnabled: false, limitType: 'earliest', limitTime: '07:00',
          targetEntity: defaultTarget, targetEntities: defaultTarget ? [defaultTarget] : [],
          actionId: firstAct.id || '', paramValue: firstAct.default ?? null
        });
      }

      let detectedPreset = 'custom';
      if (parsed.repeatType === 'single') detectedPreset = 'once';
      else if (parsed.activeDays.every(Boolean)) detectedPreset = 'daily';
      else if (parsed.activeDays.slice(0, 5).every(Boolean) && !parsed.activeDays[5] && !parsed.activeDays[6]) detectedPreset = 'workdays';
      else if (!parsed.activeDays.slice(0, 5).some(Boolean) && parsed.activeDays[5] && parsed.activeDays[6]) detectedPreset = 'weekend';

      this._draft = {
        isNew: false,
        entity_id: parsed.entity_id,
        name: parsed.name,
        activeDays: [...parsed.activeDays],
        repeatPreset: detectedPreset,
        expandedSlotIdx: null,
        planSlots: draftPlanSlots
      };
    } else {
      const firstAct = this._getActionsForEntity(defaultTarget)[0] || {};
      this._draft = {
        isNew: true,
        entity_id: null,
        name: '',
        activeDays: [true, true, true, true, true, false, false],
        repeatPreset: 'workdays',
        expandedSlotIdx: 0,
        planSlots: [
          {
            slotType: 'fixed', start: '07:00', stop: '16:00', useStop: false,
            sunOffset: 0, limitEnabled: false, limitType: 'earliest', limitTime: '07:00',
            targetEntity: defaultTarget, targetEntities: defaultTarget ? [defaultTarget] : [],
            actionId: firstAct.id || '', paramValue: firstAct.default ?? null
          }
        ]
      };
    }
    this._render();
  }

  _closeEditor() {
    this._draft = null;
    if (this._modalOverlay) {
      this._modalOverlay.remove();
      this._modalOverlay = null;
    }
    this._render();
  }
  async _saveDraft() {
    if (!this._draft || !this._hass) return;
    const d = this._draft;

    const liveInput = this._modalOverlay?.querySelector('.ed-input');
    if (liveInput) d.name = liveInput.value;

    const buildSlotActionsList = (sl) => {
      const actions = this._getActionsForEntity(sl.targetEntity);
      const actObj = actions.find(a => a.id === sl.actionId) || actions[0];
      const realService = actObj?.service || actObj?.id || 'homeassistant.turn_on';
      const serviceData = { ...(actObj?.fixedData || {}) };
      if (actObj?.param && sl.paramValue !== null && sl.paramValue !== '') {
        serviceData[actObj.param] = Number(sl.paramValue);
      }
      const ents = (Array.isArray(sl.targetEntities) && sl.targetEntities.length > 0)
        ? sl.targetEntities
        : (sl.targetEntity ? [sl.targetEntity] : []);
      return ents.map(entId => ({
        entity_id: entId,
        service: realService,
        service_data: { ...serviceData }
      }));
    };

    let timeslotsPayload = [];
    d.planSlots.forEach(sl => {
      const slotActsList = buildSlotActionsList(sl);
      const firstSlotAct = slotActsList[0] || { service: '' };
      const sType = sl.slotType || 'fixed';

      if (sType === 'sunrise' || sType === 'sunset') {
        const sunStart = this._formatSunTimeString(sType, sl.sunOffset || 0);
        if (sl.limitEnabled) {
          const limStr = (sl.limitTime || '07:00').length === 5 ? `${sl.limitTime}:00` : sl.limitTime;
          const sunCondState = (sl.limitType || 'earliest') === 'earliest' ? 'above_horizon' : 'below_horizon';
          timeslotsPayload.push(
            {
              start: sunStart,
              actions: slotActsList,
              conditions: [{ entity_id: 'sun.sun', condition: 'state', state: sunCondState }],
              condition_type: 'and'
            },
            {
              start: limStr,
              actions: slotActsList,
              conditions: [{ entity_id: 'sun.sun', condition: 'state', state: sunCondState }],
              condition_type: 'and'
            }
          );
        } else {
          timeslotsPayload.push({
            start: sunStart,
            actions: slotActsList
          });
        }

      } else {
        const slotObj = {
          start: sl.start.length === 5 ? `${sl.start}:00` : sl.start,
          actions: slotActsList
        };
        const isTurnOffAction = firstSlotAct.service.endsWith('.turn_off') || firstSlotAct.service.endsWith('.close_cover');
        if (sl.useStop && !isTurnOffAction) {
          slotObj.stop = sl.stop === '00:00' ? '23:59:59' : (sl.stop.length === 5 ? `${sl.stop}:00` : sl.stop);
        }
        timeslotsPayload.push(slotObj);
      }
    });

    const weekdays = this._arrayToWeekdays(d.activeDays);
    const finalName = d.name.trim() || 'Raum-Zeitplan';

    const cardTag = (this._config.tag || '').trim().toLowerCase();
    const existingRawTags = !d.isNew ? this._hass.states[d.entity_id]?.attributes?.tags : null;
    const existingTags = (Array.isArray(existingRawTags) ? existingRawTags : (existingRawTags ? [existingRawTags] : []))
      .map(t => String(t).trim())
      .filter(t => t && !t.startsWith('_lbl:') && !t.startsWith('_ents:') && !t.startsWith('_ord:') && t.toLowerCase() !== '_room')
      .map(t => t.toLowerCase());

    const makeSlotSig = (sl) => {
      const t = sl.slotType === 'sunrise'
        ? `sr${sl.sunOffset || 0}`
        : (sl.slotType === 'sunset' ? `ss${sl.sunOffset || 0}` : String(sl.start || '00:00'));
      const actions = this._getActionsForEntity(sl.targetEntity);
      const actObj = actions.find(a => a.id === sl.actionId) || actions[0];
      const realSrv = actObj?.service || sl.service || sl.actionId || '';
      const srv = String(realSrv).split('.').pop().toLowerCase();
      return `${t}+${srv}`.toLowerCase();
    };


    const sigCounts = {};
    const slotSigs = d.planSlots.map(sl => {
      const base = makeSlotSig(sl);
      const occ = sigCounts[base] || 0;
      sigCounts[base] = occ + 1;
      return `${base}#${occ}`;
    });

    const labelTags = d.planSlots
      .map((sl, idx) => {
        const clean = (sl.customName || '').trim();
        return clean ? `_lbl:${slotSigs[idx]}:${clean}` : '';
      })
      .filter(Boolean);

    const entTags = d.planSlots
      .map((sl, idx) => {
        const ents = (Array.isArray(sl.targetEntities) && sl.targetEntities.length > 0)
          ? sl.targetEntities
          : (sl.targetEntity ? [sl.targetEntity] : []);
        return ents.length > 1 ? `_ents:${slotSigs[idx]}:${ents.join(',')}` : '';
      })
      .filter(Boolean);

    const orderTag = d.planSlots.length > 1
      ? [`_ord:${slotSigs.join('|')}`]
      : [];

    const baseTags = cardTag
      ? Array.from(new Set(['_room', ...existingTags, cardTag]))
      : Array.from(new Set(['_room', ...existingTags]));
    const finalTags = [...baseTags, ...labelTags, ...entTags, ...orderTag];






    const payload = {
      name: finalName,
      weekdays: weekdays,
      timeslots: timeslotsPayload,
      repeat_type: d.repeatPreset === 'once' ? 'single' : 'repeat',
      ...(finalTags.length > 0 ? { tags: finalTags } : {})
    };

    try {
      if (d.isNew) {
        await this._hass.callService('scheduler', 'add', payload);
      } else {
        const wasOff = this._hass.states[d.entity_id]?.state === 'off';
        await this._hass.callService('scheduler', 'remove', {
          entity_id: d.entity_id
        });
        await this._hass.callService('scheduler', 'add', payload);
        if (wasOff) {
          setTimeout(() => {
            const created = this._getSchedules().find(s => (s.attributes.friendly_name || '').includes(finalName));
            if (created) {
              this._hass.callService('switch', 'turn_off', { entity_id: created.entity_id });
            }
          }, 500);
        }
      }

      this._draft = null;
      if (this._modalOverlay) {
        this._modalOverlay.remove();
        this._modalOverlay = null;
      }
      this._renderedHash = '';
      this._render();


    } catch (err) {
      alert(`Fehler beim Speichern:\n${err?.message || JSON.stringify(err)}`);
    }
  }
  async _deleteDraft() {
    if (!this._draft || this._draft.isNew || !this._hass) return;
    await this._hass.callService('scheduler', 'remove', {
      entity_id: this._draft.entity_id
    });
    this._draft = null;
    if (this._modalOverlay) {
      this._modalOverlay.remove();
      this._modalOverlay = null;
    }
    this._renderedHash = '';
    this._render();
  }

  _getStyles() {
    const isTransp = this._config.transparent;
    const h = this._config.height || '624px';
    return `
      :host { display: block; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, sans-serif; color: #fff; user-select: none; }
      .glass-card {
        display: flex; flex-direction: column;
        height: ${h}; max-height: ${h}; overflow: hidden; box-sizing: border-box;
        background: ${isTransp ? 'transparent' : 'linear-gradient(145deg, rgba(30, 34, 44, 0.72), rgba(16, 18, 24, 0.85))'};
        backdrop-filter: ${isTransp ? 'none' : 'blur(24px) saturate(160%)'};
        -webkit-backdrop-filter: ${isTransp ? 'none' : 'blur(24px) saturate(160%)'};
        border-radius: 28px;
        border: ${isTransp ? 'none' : '1px solid rgba(255, 255, 255, 0.14)'};
        box-shadow: ${isTransp ? 'none' : '0 24px 48px rgba(0, 0, 0, 0.45), inset 0 1px 1px rgba(255, 255, 255, 0.18)'};
        padding: ${isTransp ? '4px' : '22px'};
      }
      .header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 14px; flex-shrink: 0; gap: 10px; }
      .title-group { display: flex; align-items: center; gap: 10px; min-width: 0; }
      .header-actions { display: flex; align-items: center; gap: 10px; flex-shrink: 0; }
      .title { font-size: 20px; font-weight: 600; letter-spacing: 0.3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .header-tag-badge {
        display: inline-flex; align-items: center; padding: 3px 10px; border-radius: 999px;
        font-size: 11px; font-weight: 700; letter-spacing: 0.6px; text-transform: uppercase;
        background: ${this._config.accent_color}26; border: 1px solid ${this._config.accent_color}80;
        color: ${this._config.accent_color}; flex-shrink: 0;
      }
      .item-tag-pill {
        display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
        padding: 3px 8px; border-radius: 8px; font-size: 11px; font-weight: 700;
        text-transform: uppercase; letter-spacing: 0.5px; line-height: 1.1; white-space: nowrap;
        background: ${this._config.accent_color}26; border: 1px solid ${this._config.accent_color}66;
        color: ${this._config.accent_color};
      }
      .add-btn {
        width: 34px; height: 34px; border-radius: 50%; border: 1px solid rgba(255,255,255,0.2);
        background: rgba(255,255,255,0.1); color: #fff; font-size: 20px; line-height: 1;
        display: flex; align-items: center; justify-content: center; cursor: pointer;
        transition: all 0.2s ease; box-shadow: inset 0 1px 0 rgba(255,255,255,0.2);
      }
      .add-btn:hover { background: ${this._config.accent_color}; transform: scale(1.06); }
      .filter-bar { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 10px; margin-bottom: 6px; flex-shrink: 0; scrollbar-width: none; }
      .filter-bar::-webkit-scrollbar { display: none; }
      .filter-pill { padding: 5px 12px; border-radius: 999px; font-size: 12px; font-weight: 600; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.1); color: rgba(255,255,255,0.65); cursor: pointer; white-space: nowrap; transition: all 0.15s ease; }
      .filter-pill:hover { background: rgba(255,255,255,0.12); color: #fff; }
      .filter-pill.active { background: ${this._config.accent_color}; border-color: ${this._config.accent_color}; color: #fff; }
      .alarm-list { display: flex; flex-direction: column; gap: 12px; overflow-y: auto; flex: 1; min-height: 0; padding: 2px 4px 10px 2px; scrollbar-width: none; }
      .alarm-list::-webkit-scrollbar { display: none; }
      .alarm-item {
        display: flex; align-items: center; justify-content: space-between; padding: 14px 18px; border-radius: 20px;
        background: linear-gradient(180deg, rgba(255,255,255,0.06) 0%, rgba(255,255,255,0.015) 100%);
        box-shadow: inset 0 1px 0 0 rgba(255,255,255,0.18), inset 0 0 0 1px rgba(255,255,255,0.05), 0 8px 20px -4px rgba(0,0,0,0.45);
        cursor: pointer; flex-shrink: 0;
      }
      .alarm-item.disabled { opacity: 0.55; }
      .alarm-left { display: flex; flex-direction: column; gap: 3px; min-width: 0; padding-right: 12px; }
      .alarm-name { font-size: 14px; font-weight: 600; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .alarm-time { font-size: 24px; font-weight: 500; letter-spacing: -0.4px; line-height: 1.15; font-variant-numeric: tabular-nums; display: flex; align-items: center; gap: 8px; }
      .sun-badge { font-size: 14px; background: rgba(255, 180, 60, 0.16); color: #FFB43C; padding: 3px 10px; border-radius: 10px; border: 1px solid rgba(255, 180, 60, 0.3); font-weight: 600; }
      .days-row { display: flex; gap: 5px; margin-top: 2px; }
      .day-dot { font-size: 11px; font-weight: 600; width: 20px; height: 20px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: rgba(255,255,255,0.04); color: rgba(255,255,255,0.3); }
      .day-dot.active { background: ${this._config.accent_color}35; color: ${this._config.accent_color}; border: 1px solid ${this._config.accent_color}60; }
      .alarm-actions-list { display: flex; flex-direction: column; gap: 3px; margin-top: 4px; }
      .alarm-action-line {
        display: flex; align-items: center; gap: 6px; font-size: 12px; line-height: 1.3;
        color: rgba(255,255,255,0.78); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .alarm-action-time {
        font-weight: 700; color: ${this._config.accent_color}; font-variant-numeric: tabular-nums; flex-shrink: 0;
      }
      .alarm-action-text { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
      .alarm-next { font-size: 11px; font-weight: 500; color: #32D74B; margin-top: 2px; display: flex; align-items: center; gap: 4px; }
      .alarm-item.disabled .alarm-next { color: rgba(255,255,255,0.35); }
      .switch { position: relative; display: inline-block; width: 50px; height: 30px; flex-shrink: 0; }
      .switch input { opacity: 0; width: 0; height: 0; }
      .slider { position: absolute; cursor: pointer; inset: 0; background-color: rgba(255,255,255,0.12); transition: .25s; border-radius: 30px; box-shadow: inset 0 2px 5px rgba(0,0,0,0.45); }
      .slider:before { position: absolute; content: ""; height: 24px; width: 24px; left: 3px; bottom: 3px; background: linear-gradient(180deg, #ffffff 0%, #dcdce2 100%); transition: .25s; border-radius: 50%; box-shadow: 0 3px 6px rgba(0,0,0,0.45); }
      input:checked + .slider { background-color: ${this._config.accent_color}; }
      input:checked + .slider:before { transform: translateX(20px); }
      .empty-state { text-align: center; padding: 36px 16px; color: rgba(255,255,255,0.45); font-size: 14px; }
      .editor-overlay {
        position: fixed; inset: 0; background: rgba(0, 0, 0, 0.72); backdrop-filter: blur(12px);
        display: flex; align-items: center; justify-content: center; z-index: 9999; padding: 14px;
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, sans-serif; color: #fff; user-select: none;
      }
      .editor-modal {
        width: 100%; max-width: 440px; max-height: 92vh; overflow-y: auto; scrollbar-width: none;
        background: linear-gradient(160deg, rgba(36, 40, 52, 0.96), rgba(18, 20, 27, 0.99));
        border: 1px solid rgba(255, 255, 255, 0.16); border-radius: 28px; padding: 20px;
        box-shadow: 0 30px 70px rgba(0, 0, 0, 0.75); animation: popIn 0.2s cubic-bezier(0.16, 1, 0.3, 1);
      }
      .editor-modal::-webkit-scrollbar { display: none; }
      @keyframes popIn { from { transform: scale(0.94); opacity: 0; } to { transform: scale(1); opacity: 1; } }
      .ed-top { display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; gap: 8px; }
      .ed-title { font-size: 17px; font-weight: 600; }
      .ed-top-actions { display: flex; align-items: center; gap: 6px; }
      .act-pill-btn { background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.18); color: #fff; border-radius: 10px; padding: 5px 9px; font-size: 12px; font-weight: 500; cursor: pointer; transition: all 0.15s ease; }
      .act-pill-btn:hover { background: rgba(255,255,255,0.18); }
      .act-pill-btn.success { background: rgba(50,215,75,0.22); border-color: rgba(50,215,75,0.5); color: #32D74B; }
      .del-btn { background: rgba(255,69,58,0.18); border: 1px solid rgba(255,69,58,0.4); color: #FF453A; border-radius: 10px; padding: 5px 10px; font-size: 12px; cursor: pointer; }
      .seg-control { display: flex; background: rgba(0,0,0,0.35); border-radius: 12px; padding: 3px; margin-bottom: 10px; border: 1px solid rgba(255,255,255,0.08); }
      .seg-btn { flex: 1; padding: 7px 6px; border: none; border-radius: 9px; background: transparent; color: rgba(255,255,255,0.6); font-size: 12px; font-weight: 600; cursor: pointer; transition: all 0.2s; }
      .seg-btn.active { background: rgba(255,255,255,0.16); color: #fff; box-shadow: 0 2px 6px rgba(0,0,0,0.3); }
      .wheel-wrap { position: relative; display: flex; justify-content: center; align-items: center; gap: 6px; height: 150px; background: rgba(0,0,0,0.28); border-radius: 18px; margin-bottom: 12px; overflow: hidden; border: 1px solid rgba(255,255,255,0.08); }
      .wheel-highlight { position: absolute; left: 14px; right: 14px; height: 42px; background: rgba(255,255,255,0.08); border-radius: 12px; pointer-events: none; border-top: 1px solid rgba(255,255,255,0.14); border-bottom: 1px solid rgba(255,255,255,0.14); }
      .wheel-col { width: 76px; height: 150px; overflow-y: scroll; scroll-snap-type: y mandatory; scrollbar-width: none; text-align: center; z-index: 2; }
      .wheel-col::-webkit-scrollbar { display: none; }
      .wheel-pad { height: 54px; }
      .wheel-item { height: 42px; line-height: 42px; font-size: 24px; font-weight: 500; color: rgba(255,255,255,0.35); scroll-snap-align: center; font-variant-numeric: tabular-nums; transition: color 0.15s, transform 0.15s; cursor: pointer; }
      .wheel-item.selected { color: #fff; font-weight: 600; transform: scale(1.08); }
      .wheel-colon { font-size: 24px; font-weight: 600; color: rgba(255,255,255,0.6); z-index: 2; padding-bottom: 3px; }
      .sun-box { background: rgba(0,0,0,0.28); border-radius: 18px; padding: 14px; margin-bottom: 12px; border: 1px solid rgba(255,255,255,0.08); text-align: center; }
      .sun-val { font-size: 20px; font-weight: 700; color: #FFB43C; margin-bottom: 6px; }
      .sun-slider { width: 100%; accent-color: #FFB43C; cursor: pointer; margin: 6px 0; }
      .ed-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.7px; color: rgba(255,255,255,0.45); margin: 10px 0 6px; font-weight: 600; }
      .ed-days { display: flex; justify-content: space-between; gap: 5px; margin-bottom: 12px; }
      .ed-day-btn { flex: 1; height: 36px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.05); color: rgba(255,255,255,0.6); font-weight: 600; font-size: 12px; cursor: pointer; }
      .ed-day-btn.active { background: ${this._config.accent_color}; color: #fff; border-color: ${this._config.accent_color}; }
      .ed-input, .ed-select { width: 100%; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.13); border-radius: 12px; padding: 10px 12px; color: #fff; font-size: 14px; box-sizing: border-box; margin-bottom: 10px; outline: none; }
      .ed-select { background: #232834; font-size: 14px; min-height: 40px; }
      .extra-targets-wrap { display: flex; flex-wrap: wrap; gap: 6px; margin: -2px 0 10px 0; }
      .target-chip { display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; background: ${this._config.accent_color}26; border: 1px solid ${this._config.accent_color}70; color: #fff; cursor: pointer; }
      .target-chip:hover { background: rgba(255,69,58,0.22); border-color: rgba(255,69,58,0.5); }
      .add-target-select { width: 100%; background: rgba(255,255,255,0.04); border: 1px dashed rgba(255,255,255,0.22); border-radius: 12px; padding: 9px 12px; color: rgba(255,255,255,0.86); font-size: 13px; min-height: 38px; margin-bottom: 10px; outline: none; cursor: pointer; }
      .param-box { background: rgba(255,255,255,0.04); border-radius: 12px; padding: 10px 12px; margin-bottom: 10px; border: 1px solid rgba(255,255,255,0.08); }
      .param-head { display: flex; justify-content: space-between; font-size: 13px; margin-bottom: 6px; color: rgba(255,255,255,0.88); }
      .param-val { font-weight: 700; color: ${this._config.accent_color}; font-size: 14px; }
      .param-slider { width: 100%; height: 24px; accent-color: ${this._config.accent_color}; cursor: pointer; }
      .plan-card {
        background: linear-gradient(180deg, ${this._config.accent_color}18 0%, rgba(255,255,255,0.06) 100%);
        border: 1.5px solid ${this._config.accent_color}99;
        box-shadow: 0 8px 24px -4px rgba(0, 0, 0, 0.5), 0 0 0 1px ${this._config.accent_color}26;
        border-radius: 14px; padding: 10px 12px; margin-bottom: 9px; transition: all 0.2s ease;
      }
      .plan-card.collapsed {
        background: rgba(255,255,255,0.04);
        border: 1px solid rgba(255,255,255,0.1);
        box-shadow: none;
        padding: 9px 11px;
      }
      .plan-summary-bar {
        display: flex; flex-direction: column; gap: 6px;
        cursor: pointer; user-select: none;
      }
      .plan-summary-left {
        display: flex; align-items: center; gap: 7px; min-width: 0; width: 100%;
        font-size: 13.5px; font-weight: 600; color: #fff;
      }
      .plan-summary-chevron { color: rgba(255,255,255,0.6); font-size: 12px; width: 12px; flex-shrink: 0; }
      .plan-summary-time { color: ${this._config.accent_color}; font-weight: 700; font-size: 13.5px; font-variant-numeric: tabular-nums; flex-shrink: 0; }
      .plan-summary-text { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: rgba(255,255,255,0.92); flex: 1; }
      .plan-summary-actions { display: flex; align-items: center; justify-content: flex-end; gap: 6px; width: 100%; }
      .plan-move-btn {
        width: 30px; height: 28px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.15);
        background: rgba(255,255,255,0.07); color: rgba(255,255,255,0.9); font-size: 11px;
        cursor: pointer; display: flex; align-items: center; justify-content: center; padding: 0;
      }
      .plan-move-btn:hover:not(:disabled) { background: rgba(255,255,255,0.18); color: #fff; }
      .plan-move-btn:disabled { opacity: 0.25; cursor: default; }
      .plan-body { margin-top: 10px; padding-top: 10px; border-top: 1px solid rgba(255,255,255,0.1); }
      .plan-row { display: flex; align-items: center; gap: 8px; margin-bottom: 9px; }
      .plan-time-input { flex: 1; background: #232834; border: 1px solid rgba(255,255,255,0.15); border-radius: 10px; padding: 8px 6px; color: #fff; font-size: 14px; font-weight: 600; text-align: center; color-scheme: dark; }
      .plan-time-btn {
        flex: 1; background: #232834; border: 1px solid rgba(255,255,255,0.16); border-radius: 10px;
        padding: 9px 10px; color: #fff; font-size: 15px; font-weight: 700; text-align: center;
        font-variant-numeric: tabular-nums; cursor: pointer; transition: all 0.15s ease; min-height: 38px;
      }
      .plan-time-btn:hover { background: rgba(255,255,255,0.12); }
      .plan-time-btn.active { border-color: ${this._config.accent_color}; background: ${this._config.accent_color}22; color: #fff; }
      .slot-wheel-box { margin-bottom: 9px; }
      .plan-del-btn { width: 30px; height: 28px; border-radius: 8px; border: 1px solid rgba(255,69,58,0.38); background: rgba(255,69,58,0.16); color: #FF453A; font-size: 13px; cursor: pointer; flex-shrink: 0; display: flex; align-items: center; justify-content: center; padding: 0; }
      .plan-add-btn { width: 100%; padding: 10px; border-radius: 12px; border: 1px dashed rgba(255,255,255,0.26); background: rgba(255,255,255,0.04); color: rgba(255,255,255,0.88); font-size: 13px; font-weight: 600; cursor: pointer; margin-bottom: 10px; min-height: 40px; }
      .plan-add-btn:hover { background: rgba(255,255,255,0.09); color: #fff; }
      .plan-test-btn { height: 28px; padding: 0 9px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.18); background: rgba(255,255,255,0.08); color: #fff; font-size: 11px; font-weight: 600; cursor: pointer; flex-shrink: 0; display: flex; align-items: center; justify-content: center; }
      .plan-test-btn.success { background: rgba(50,215,75,0.22); border-color: rgba(50,215,75,0.5); color: #32D74B; }
      .ed-actions { display: flex; gap: 10px; margin-top: 12px; }
      .ed-btn { flex: 1; padding: 12px; border-radius: 13px; border: none; font-size: 14.5px; font-weight: 600; cursor: pointer; min-height: 42px; }
      .ed-btn.cancel { background: rgba(255,255,255,0.08); color: rgba(255,255,255,0.85); }
      .ed-btn.save { background: ${this._config.accent_color}; color: #fff; }
      @media (min-width: 601px) {
        .plan-body .seg-control { padding: 4px !important; margin-bottom: 10px !important; }
        .plan-body .seg-btn { padding: 8px 6px !important; font-size: 12.5px !important; min-height: 34px; }
        .plan-body .plan-row label { font-size: 14px !important; gap: 6px !important; flex-shrink: 0; white-space: nowrap; }
        .plan-body .plan-row input[type="checkbox"] { width: 18px; height: 18px; cursor: pointer; flex-shrink: 0; accent-color: ${this._config.accent_color}; }
        .plan-body .ed-input { height: 42px; padding: 10px 12px !important; font-size: 14px !important; }
      }
      @media (max-width: 600px) {
        .plan-body .seg-control { padding: 4px; }
        .plan-body .seg-btn { padding: 9px 6px !important; min-height: 36px; }
        .plan-body .ed-input,
        .plan-body .ed-select,
        .plan-body .add-target-select {
          height: 46px !important;
          min-height: 46px !important;
          padding: 0 14px !important;
          line-height: 44px !important;
        }
      }
    `;

  }
  _render() {
    if (!this.shadowRoot) return;
    const prevList = this.shadowRoot.querySelector('.alarm-list');
    const prevListScroll = prevList ? prevList.scrollTop : 0;

    this.shadowRoot.innerHTML = '';
    const style = document.createElement('style');
    style.textContent = this._getStyles();
    this.shadowRoot.appendChild(style);

    const card = document.createElement('div');
    card.className = 'glass-card';

    const allSchedules = this._getSchedules();
    const header = document.createElement('div');
    header.className = 'header';
    const titleGroup = document.createElement('div');
    titleGroup.className = 'title-group';
    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = this._config.title;
    titleGroup.appendChild(title);

    const activeTag = (this._config.tag || '').trim();
    if (activeTag) {
      const tagBadge = document.createElement('span');
      tagBadge.className = 'header-tag-badge';
      tagBadge.textContent = activeTag;
      titleGroup.appendChild(tagBadge);
    }

    const headerActions = document.createElement('div');
    headerActions.className = 'header-actions';

    if (this._config.show_header_toggle && allSchedules.length > 0) {
      const anyActive = allSchedules.some(s => s.state === 'on' || s.state === 'triggered');
      const mLabel = document.createElement('label');
      mLabel.className = 'switch';
      mLabel.title = 'Alle Raum-Schaltuhren dieser Karte umschalten';
      const mInput = document.createElement('input');
      mInput.type = 'checkbox';
      mInput.checked = anyActive;
      mInput.addEventListener('change', () => {
        const srv = mInput.checked ? 'turn_on' : 'turn_off';
        const ids = allSchedules.map(s => s.entity_id);
        this._hass.callService('switch', srv, { entity_id: ids });
      });
      const mSlider = document.createElement('span');
      mSlider.className = 'slider';
      mLabel.append(mInput, mSlider);
      headerActions.appendChild(mLabel);
    }

    const addBtn = document.createElement('button');
    addBtn.className = 'add-btn';
    addBtn.textContent = '+';
    addBtn.addEventListener('click', () => this._openEditor(null));
    headerActions.appendChild(addBtn);

    header.append(titleGroup, headerActions);
    card.appendChild(header);
    const parsedList = allSchedules.map(s => ({ raw: s, parsed: this._parseSchedule(s) }));
    const domainLabels = {
      cover: 'Rollos', light: 'Licht', climate: 'Heizung', switch: 'Schalter',
      fan: 'Lüftung', scene: 'Szenen', script: 'Skripte', number: 'Werte',
      input_number: 'Werte', media_player: 'Media'
    };

    const filterOptions = [
      { id: 'all', label: 'Alle' },
      { id: 'active', label: 'Aktiv' }
    ];
    const presentDomains = Array.from(new Set(
      parsedList.flatMap(x => x.parsed.allEntities.map(e => e.split('.')[0]).filter(Boolean))
    ));
    presentDomains.forEach(dom => {
      if (domainLabels[dom] && !filterOptions.some(f => f.label === domainLabels[dom])) {
        filterOptions.push({ id: `dom:${dom}`, label: domainLabels[dom] });
      }
    });

    if (parsedList.length > 1 && filterOptions.length > 2) {
      const filterBar = document.createElement('div');
      filterBar.className = 'filter-bar';
      filterOptions.forEach(opt => {
        const pill = document.createElement('button');
        pill.className = `filter-pill ${this._activeFilter === opt.id ? 'active' : ''}`;
        pill.textContent = opt.label;
        pill.addEventListener('click', () => {
          this._activeFilter = opt.id;
          this._render();
        });
        filterBar.appendChild(pill);
      });
      card.appendChild(filterBar);
    }

    const filtered = parsedList.filter(({ parsed }) => {
      if (this._activeFilter === 'active') return parsed.enabled;
      if (this._activeFilter.startsWith('dom:')) {
        const targetDom = this._activeFilter.slice(4);
        return parsed.allEntities.some(e => e.split('.')[0] === targetDom || domainLabels[e.split('.')[0]] === domainLabels[targetDom]);
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (a.parsed.enabled !== b.parsed.enabled) return a.parsed.enabled ? -1 : 1;
      const tA = a.parsed.nextTrigger ? new Date(a.parsed.nextTrigger).getTime() : Infinity;
      const tB = b.parsed.nextTrigger ? new Date(b.parsed.nextTrigger).getTime() : Infinity;
      if (tA !== tB) return tA - tB;
      return a.parsed.name.localeCompare(b.parsed.name);
    });

    const list = document.createElement('div');
    list.className = 'alarm-list';

    if (allSchedules.length === 0) {
      const demoItems = [
        {
          name: 'Wohnzimmer Alltag (DEMO)',
          time: '🏢 07:00 – 22:30',
          days: [true, true, true, true, true, false, false],
          lines: [
            { time: '07:00', text: 'Rollo Wohnzimmer → Öffnen' },
            { time: '18:30', text: 'Stehlampe → Ein (60%)' },
            { time: '22:30', text: 'Alle Lichter → Aus' }
          ],
          next: '⏱ Beispiel-Ansicht • Tippe auf + für deine erste Raum-Uhr',
          enabled: true
        },
        {
          name: 'Küche Morgen & Abend (DEMO)',
          time: '🏢 06:30 – 21:00',
          days: [true, true, true, true, true, true, true],
          lines: [
            { time: '06:30', text: 'Heizung Küche → 21.5 °C' },
            { time: '21:00', text: 'Heizung Küche → 18.0 °C' }
          ],
          next: '',
          enabled: false
        }
      ];
      const dayLabels = ['M', 'D', 'M', 'D', 'F', 'S', 'S'];
      demoItems.forEach(demo => {
        const item = document.createElement('div');
        item.className = `alarm-item ${demo.enabled ? '' : 'disabled'}`;
        item.style.opacity = demo.enabled ? '0.82' : '0.5';
        item.addEventListener('click', () => this._openEditor(null));

        const left = document.createElement('div');
        left.className = 'alarm-left';

        const nameEl = document.createElement('div');
        nameEl.className = 'alarm-name';
        nameEl.textContent = demo.name;

        const timeEl = document.createElement('div');
        timeEl.className = 'alarm-time';
        timeEl.textContent = demo.time;

        const daysEl = document.createElement('div');
        daysEl.className = 'days-row';
        demo.days.forEach((isAct, idx) => {
          const dot = document.createElement('span');
          dot.className = `day-dot ${isAct ? 'active' : ''}`;
          dot.textContent = dayLabels[idx];
          daysEl.appendChild(dot);
        });

        const actionsWrap = document.createElement('div');
        actionsWrap.className = 'alarm-actions-list';
        demo.lines.forEach(line => {
          const lineEl = document.createElement('div');
          lineEl.className = 'alarm-action-line';
          const tSpan = document.createElement('span');
          tSpan.className = 'alarm-action-time';
          tSpan.textContent = line.time;
          const txtSpan = document.createElement('span');
          txtSpan.className = 'alarm-action-text';
          txtSpan.textContent = line.text;
          lineEl.append(tSpan, txtSpan);
          actionsWrap.appendChild(lineEl);
        });

        left.append(nameEl, timeEl, daysEl, actionsWrap);
        if (demo.next) {
          const nextEl = document.createElement('div');
          nextEl.className = 'alarm-next';
          nextEl.textContent = demo.next;
          left.appendChild(nextEl);
        }

        const switchLabel = document.createElement('label');
        switchLabel.className = 'switch';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = demo.enabled;
        input.disabled = true;
        const slider = document.createElement('span');
        slider.className = 'slider';
        switchLabel.append(input, slider);

        item.append(left, switchLabel);
        list.appendChild(item);
      });
    } else if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'Keine Schaltuhren in diesem Filter.';
      list.appendChild(empty);
    } else {
      const dayLabels = ['M', 'D', 'M', 'D', 'F', 'S', 'S'];
      filtered.forEach(({ raw: stateObj, parsed: p }) => {
        const item = document.createElement('div');
        item.className = `alarm-item ${p.enabled ? '' : 'disabled'}`;
        item.addEventListener('click', e => {
          if (e.target.closest('.switch')) return;
          this._openEditor(stateObj);
        });

        const left = document.createElement('div');
        left.className = 'alarm-left';

        const nameEl = document.createElement('div');
        nameEl.className = 'alarm-name';
        nameEl.textContent = p.name;

        const timeEl = document.createElement('div');
        timeEl.className = 'alarm-time';
        timeEl.style.fontSize = '13px';
        timeEl.style.fontWeight = '500';
        const nextStr = this._formatNextTrigger(p);
        if (!p.enabled) {
          timeEl.textContent = '🏢 Deaktiviert';
        } else if (nextStr) {
          timeEl.style.color = '#32D74B';
          timeEl.textContent = `🏢 ${nextStr.replace(/^⏱\s*/, '')}`;
        } else {
          timeEl.textContent = '🏢 Zeitplan';
        }

        if (activeTag) {
          const itemTag = document.createElement('span');
          itemTag.className = 'item-tag-pill';
          const tagLabel = `#${activeTag}`;
          itemTag.textContent = tagLabel;
          if (tagLabel.length > 10) {
            const scaledSize = Math.max(8, Math.floor((10 / tagLabel.length) * 11));
            itemTag.style.fontSize = `${scaledSize}px`;
            itemTag.style.letterSpacing = '0px';
          }
          timeEl.appendChild(itemTag);
        }

        const daysEl = document.createElement('div');
        daysEl.className = 'days-row';
        p.activeDays.forEach((isAct, idx) => {
          const dot = document.createElement('span');
          dot.className = `day-dot ${isAct ? 'active' : ''}`;
          dot.textContent = dayLabels[idx];
          daysEl.appendChild(dot);
        });
        const actionsWrap = document.createElement('div');
        actionsWrap.className = 'alarm-actions-list';

        const roomInfo = this._getRoomActionLines(p);
        const countEl = document.createElement('div');
        countEl.style.cssText = 'font-size: 11px; font-weight: 600; color: rgba(255,255,255,0.48); margin-bottom: 1px;';
        countEl.textContent = roomInfo.header;
        actionsWrap.appendChild(countEl);

        const timeToMin = (tStr) => {
          const s = String(tStr || '').trim();
          if (s.startsWith('🌅')) return 6 * 60;
          if (s.startsWith('🌇')) return 18 * 60;
          const m = s.match(/^(\d{1,2}):(\d{2})/);
          return m ? (parseInt(m[1], 10) * 60 + parseInt(m[2], 10)) : 9999;
        };
        const sortedLines = [...roomInfo.lines].sort((a, b) => timeToMin(a.time) - timeToMin(b.time));

        sortedLines.forEach(line => {
          const lineEl = document.createElement('div');
          lineEl.className = 'alarm-action-line';

          const tSpan = document.createElement('span');
          tSpan.className = 'alarm-action-time';
          tSpan.textContent = line.time;

          const txtSpan = document.createElement('span');
          txtSpan.className = 'alarm-action-text';
          txtSpan.textContent = line.text;

          lineEl.append(tSpan, txtSpan);
          actionsWrap.appendChild(lineEl);
        });

        left.append(nameEl, timeEl, daysEl, actionsWrap);


        const switchLabel = document.createElement('label');
        switchLabel.className = 'switch';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = p.enabled;
        input.addEventListener('change', () => {
          const srv = input.checked ? 'turn_on' : 'turn_off';
          this._hass.callService('switch', srv, { entity_id: p.entity_id });
        });
        const slider = document.createElement('span');
        slider.className = 'slider';
        switchLabel.append(input, slider);

        item.append(left, switchLabel);
        list.appendChild(item);
      });
    }

    card.appendChild(list);
    this.shadowRoot.appendChild(card);

    const newList = this.shadowRoot.querySelector('.alarm-list');
    if (newList && prevListScroll > 0) newList.scrollTop = prevListScroll;

    if (this._draft) {
      const freshOverlay = this._buildEditorElement();
      if (this._modalOverlay && document.body.contains(this._modalOverlay)) {
        const oldModal = this._modalOverlay.querySelector('.editor-modal');
        const newModal = freshOverlay.querySelector('.editor-modal');
        if (oldModal && newModal) {
          const prevScroll = oldModal.scrollTop;
          oldModal.replaceChildren(...newModal.childNodes);
          oldModal.scrollTop = prevScroll;
        }
      } else {
        const modalStyle = document.createElement('style');
        modalStyle.textContent = this._getStyles();
        freshOverlay.prepend(modalStyle);
        document.body.appendChild(freshOverlay);
        this._modalOverlay = freshOverlay;
      }
    } else if (this._modalOverlay) {
      this._modalOverlay.remove();
      this._modalOverlay = null;
    }
  }
  _buildEditorElement() {
    const d = this._draft;
    const targets = this._getTargetEntities();

    const overlay = document.createElement('div');
    overlay.className = 'editor-overlay';
    let downOnBackdrop = false;
    overlay.addEventListener('pointerdown', e => {
      e.stopPropagation();
      downOnBackdrop = (e.target === overlay);
    });
    overlay.addEventListener('mousedown', e => e.stopPropagation());
    overlay.addEventListener('click', e => {
      e.stopPropagation();
      if (downOnBackdrop && e.target === overlay) {
        this._closeEditor();
      }
      downOnBackdrop = false;
    });

    const modal = document.createElement('div');
    modal.className = 'editor-modal';
    modal.addEventListener('click', e => e.stopPropagation());

    const top = document.createElement('div');
    top.className = 'ed-top';
    const edTitle = document.createElement('div');
    edTitle.className = 'ed-title';
    edTitle.textContent = d.isNew ? 'Neue Raum-Schaltuhr' : 'Raum-Schaltuhr bearbeiten';
    top.appendChild(edTitle);

    const topActions = document.createElement('div');
    topActions.className = 'ed-top-actions';

    if (!d.isNew) {
      const dupBtn = document.createElement('button');
      dupBtn.type = 'button';
      dupBtn.className = 'act-pill-btn';
      dupBtn.textContent = 'Kopieren';
      dupBtn.addEventListener('click', () => {
        this._draft.isNew = true;
        this._draft.entity_id = null;
        this._draft.name = `${this._draft.name} (Kopie)`.trim();
        this._render();
      });
      topActions.appendChild(dupBtn);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'del-btn';
      delBtn.textContent = 'Löschen';
      delBtn.addEventListener('click', () => this._deleteDraft());
      topActions.appendChild(delBtn);
    }
    top.appendChild(topActions);
    modal.appendChild(top);
    const nameLbl = document.createElement('div');
    nameLbl.className = 'ed-label';
    nameLbl.textContent = 'Name der Raum-Schaltuhr';
    modal.appendChild(nameLbl);

    const nameInp = document.createElement('input');
    nameInp.className = 'ed-input';
    nameInp.type = 'text';
    nameInp.placeholder = 'z. B. Wohnzimmer Alltag';
    nameInp.value = d.name;
    nameInp.addEventListener('input', e => { this._draft.name = e.target.value; });
    modal.appendChild(nameInp);

    const repLbl = document.createElement('div');
    repLbl.className = 'ed-label';
    repLbl.textContent = 'Wiederholung';
    modal.appendChild(repLbl);

    const repSeg = document.createElement('div');
    repSeg.className = 'seg-control';
    [
      { id: 'workdays', label: 'Werktage' },
      { id: 'weekend', label: 'Wochenende' },
      { id: 'daily', label: 'Täglich' },
      { id: 'once', label: 'Einmal' }
    ].forEach(p => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `seg-btn ${d.repeatPreset === p.id ? 'active' : ''}`;
      btn.textContent = p.label;
      btn.addEventListener('click', () => {
        this._draft.repeatPreset = p.id;
        if (p.id === 'workdays') this._draft.activeDays = [true, true, true, true, true, false, false];
        else if (p.id === 'weekend') this._draft.activeDays = [false, false, false, false, false, true, true];
        else if (p.id === 'daily') this._draft.activeDays = [true, true, true, true, true, true, true];
        else if (p.id === 'once' && !this._draft.activeDays.some(Boolean)) {
          this._draft.activeDays = [true, true, true, true, true, true, true];
        }
        this._render();
      });
      repSeg.appendChild(btn);
    });
    modal.appendChild(repSeg);

    const daysRow = document.createElement('div');
    daysRow.className = 'ed-days';
    ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].forEach((dayName, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ed-day-btn ${d.activeDays[idx] ? 'active' : ''}`;
      btn.textContent = dayName;
      btn.addEventListener('click', () => {
        this._draft.activeDays[idx] = !this._draft.activeDays[idx];
        if (this._draft.repeatPreset !== 'once') this._draft.repeatPreset = 'custom';
        this._render();
      });
      daysRow.appendChild(btn);
    });
    modal.appendChild(daysRow);
    const slotsLbl = document.createElement('div');
    slotsLbl.className = 'ed-label';
    slotsLbl.textContent = 'Schaltpunkte & Geräte';
    modal.appendChild(slotsLbl);

    d.planSlots.forEach((slot, idx) => {
      const isExpanded = (d.expandedSlotIdx === idx);
      const cardBox = document.createElement('div');
      cardBox.className = `plan-card ${isExpanded ? '' : 'collapsed'}`;

      const sType = slot.slotType || 'fixed';
      let sumTime = slot.start;
      if (sType === 'sunrise') sumTime = `🌅 ${(slot.sunOffset || 0) >= 0 ? '+' : ''}${slot.sunOffset || 0}m`;
      else if (sType === 'sunset') sumTime = `🌇 ${(slot.sunOffset || 0) >= 0 ? '+' : ''}${slot.sunOffset || 0}m`;
      else if (slot.useStop && slot.stop) sumTime = `${slot.start}–${slot.stop}`;

      const slActsForSum = this._getActionsForEntity(slot.targetEntity);
      const actForSum = slActsForSum.find(a => a.id === slot.actionId) || slActsForSum[0] || {};
      const sumSrv = actForSum.service || actForSum.id || '';
      const sumData = { ...(actForSum.fixedData || {}) };
      if (actForSum.param && slot.paramValue !== null && slot.paramValue !== '') {
        sumData[actForSum.param] = Number(slot.paramValue);
      }
      const extraCnt = (slot.targetEntities?.length || 1) - 1;
      const sumDesc = this._formatSingleActionShort(slot.targetEntity, sumSrv, sumData, extraCnt, slot.customName || '');

      // Kompakte, klickbare Zusammenfassungs-Kopfzeile
      const sumBar = document.createElement('div');
      sumBar.className = 'plan-summary-bar';

      const sumLeft = document.createElement('div');
      sumLeft.className = 'plan-summary-left';
      sumLeft.addEventListener('click', () => {
        this._draft.expandedSlotIdx = isExpanded ? null : idx;
        this._draft.activeWheelTarget = null;
        this._render();
      });

      const chev = document.createElement('span');
      chev.className = 'plan-summary-chevron';
      chev.textContent = isExpanded ? '▾' : '▸';

      const tBadge = document.createElement('span');
      tBadge.className = 'plan-summary-time';
      tBadge.textContent = sumTime;

      const dText = document.createElement('span');
      dText.className = 'plan-summary-text';
      dText.textContent = sumDesc;

      sumLeft.append(chev, tBadge, dText);
      sumBar.appendChild(sumLeft);

      const sumActions = document.createElement('div');
      sumActions.className = 'plan-summary-actions';

      // Hoch- & Runter-Verschieben
      if (d.planSlots.length > 1) {
        const upBtn = document.createElement('button');
        upBtn.type = 'button';
        upBtn.className = 'plan-move-btn';
        upBtn.textContent = '▲';
        upBtn.title = 'Nach oben verschieben';
        upBtn.disabled = (idx === 0);
        upBtn.addEventListener('click', e => {
          e.stopPropagation();
          if (idx === 0) return;
          const arr = this._draft.planSlots;
          [arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]];
          if (this._draft.expandedSlotIdx === idx) this._draft.expandedSlotIdx = idx - 1;
          else if (this._draft.expandedSlotIdx === idx - 1) this._draft.expandedSlotIdx = idx;
          this._render();
        });

        const downBtn = document.createElement('button');
        downBtn.type = 'button';
        downBtn.className = 'plan-move-btn';
        downBtn.textContent = '▼';
        downBtn.title = 'Nach unten verschieben';
        downBtn.disabled = (idx === d.planSlots.length - 1);
        downBtn.addEventListener('click', e => {
          e.stopPropagation();
          if (idx >= d.planSlots.length - 1) return;
          const arr = this._draft.planSlots;
          [arr[idx + 1], arr[idx]] = [arr[idx], arr[idx + 1]];
          if (this._draft.expandedSlotIdx === idx) this._draft.expandedSlotIdx = idx + 1;
          else if (this._draft.expandedSlotIdx === idx + 1) this._draft.expandedSlotIdx = idx;
          this._render();
        });

        sumActions.append(upBtn, downBtn);
      }

      // Live-Test für genau diesen Schaltpunkt
      const testSlotBtn = document.createElement('button');
      testSlotBtn.type = 'button';
      testSlotBtn.className = 'plan-test-btn';
      testSlotBtn.textContent = '▶ Test';
      testSlotBtn.title = 'Diesen Schaltpunkt sofort testen';

      testSlotBtn.addEventListener('click', async e => {
        e.stopPropagation();
        if (!this._hass || !slot.targetEntity) return;
        const slActs = this._getActionsForEntity(slot.targetEntity);
        const actObj = slActs.find(a => a.id === slot.actionId) || slActs[0];
        if (!actObj) return;
        const [srvDom, srvName] = (actObj.service || actObj.id || 'homeassistant.turn_on').split('.');
        const testEnts = (Array.isArray(slot.targetEntities) && slot.targetEntities.length > 0) ? slot.targetEntities : [slot.targetEntity];
        const srvData = { entity_id: testEnts, ...(actObj.fixedData || {}) };
        if (actObj.param && slot.paramValue !== null && slot.paramValue !== '') {
          srvData[actObj.param] = Number(slot.paramValue);
        }
        try {
          await this._hass.callService(srvDom, srvName, srvData);
          testSlotBtn.textContent = '✓';
          testSlotBtn.classList.add('success');
          setTimeout(() => { testSlotBtn.textContent = '▶'; testSlotBtn.classList.remove('success'); }, 1500);
        } catch (err) { alert(`Fehler:\n${err?.message || JSON.stringify(err)}`); }
      });
      sumActions.appendChild(testSlotBtn);

      if (d.planSlots.length > 1) {
        const delSlotBtn = document.createElement('button');
        delSlotBtn.type = 'button';
        delSlotBtn.className = 'plan-del-btn';
        delSlotBtn.style.cssText = 'width:24px; height:26px; font-size:12px;';
        delSlotBtn.textContent = '✕';
        delSlotBtn.title = 'Schaltpunkt entfernen';
        delSlotBtn.addEventListener('click', e => {
          e.stopPropagation();
          this._draft.planSlots.splice(idx, 1);
          if (this._draft.expandedSlotIdx === idx) this._draft.expandedSlotIdx = null;
          else if (this._draft.expandedSlotIdx > idx) this._draft.expandedSlotIdx -= 1;
          this._render();
        });
        sumActions.appendChild(delSlotBtn);
      }

      sumBar.appendChild(sumActions);
      cardBox.appendChild(sumBar);

      if (!isExpanded) {
        modal.appendChild(cardBox);
        return;
      }

      const bodyBox = document.createElement('div');
      bodyBox.className = 'plan-body';

      const headRow = document.createElement('div');
      headRow.style.cssText = 'display:flex; align-items:center; justify-content:space-between; gap:6px; margin-bottom:8px;';

      const miniSeg = document.createElement('div');
      miniSeg.className = 'seg-control';
      miniSeg.style.cssText = 'margin-bottom:0; flex:1; padding:2px;';
      [
        { id: 'fixed', label: 'Uhrzeit' },
        { id: 'sunrise', label: '🌅 Aufgang' },
        { id: 'sunset', label: '🌇 Untergang' }
      ].forEach(t => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `seg-btn ${sType === t.id ? 'active' : ''}`;
        b.style.cssText = 'padding:4px 4px; font-size:11px;';
        b.textContent = t.label;
        b.addEventListener('click', () => {
          this._draft.planSlots[idx].slotType = t.id;
          this._render();
        });
        miniSeg.appendChild(b);
      });
      headRow.appendChild(miniSeg);
      bodyBox.appendChild(headRow);

      // Zeit-Auswahl (feste Uhrzeit oder Sonne inkl. Offset & Zeitgrenze)
      // Zeit-Auswahl (feste Uhrzeit mit großem 3D-Scrollrad oder Sonne)
      if (sType === 'fixed') {
        const activeTarget = this._draft.activeWheelTarget || null;
        const isStartOpen = activeTarget && activeTarget.idx === idx && activeTarget.field === 'start';
        const isStopOpen = activeTarget && activeTarget.idx === idx && activeTarget.field === 'stop';

        const row = document.createElement('div');
        row.className = 'plan-row';

        const btnStart = document.createElement('button');
        btnStart.type = 'button';
        btnStart.className = `plan-time-btn ${isStartOpen ? 'active' : ''}`;
        if (isStartOpen) {
          btnStart.style.background = this._config.accent_color;
          btnStart.style.borderColor = this._config.accent_color;
        }
        btnStart.textContent = slot.start;
        btnStart.addEventListener('click', () => {
          this._draft.activeWheelTarget = isStartOpen ? null : { idx, field: 'start' };
          this._render();
        });
        row.appendChild(btnStart);

        const stopToggle = document.createElement('label');
        stopToggle.style.cssText = 'display:flex; align-items:center; gap:4px; font-size:12px; color:rgba(255,255,255,0.75); cursor:pointer; white-space:nowrap; padding: 0 4px;';
        const stopCb = document.createElement('input');
        stopCb.type = 'checkbox';
        stopCb.checked = Boolean(slot.useStop);
        stopCb.addEventListener('change', e => {
          this._draft.planSlots[idx].useStop = e.target.checked;
          if (!e.target.checked && isStopOpen) this._draft.activeWheelTarget = null;
          this._render();
        });
        stopToggle.append(stopCb, document.createTextNode('bis'));
        row.appendChild(stopToggle);

        if (slot.useStop) {
          const btnStop = document.createElement('button');
          btnStop.type = 'button';
          btnStop.className = `plan-time-btn ${isStopOpen ? 'active' : ''}`;
          if (isStopOpen) {
            btnStop.style.background = this._config.accent_color;
            btnStop.style.borderColor = this._config.accent_color;
          }
          btnStop.textContent = slot.stop;
          btnStop.addEventListener('click', () => {
            this._draft.activeWheelTarget = isStopOpen ? null : { idx, field: 'stop' };
            this._render();
          });
          row.appendChild(btnStop);
        }
        bodyBox.appendChild(row);

        // Großes 3D-Scrollrad einblenden, wenn Start- oder Endzeit dieses Schaltpunkts angetippt wurde
        if (isStartOpen || isStopOpen) {
          const fieldKey = isStartOpen ? 'start' : 'stop';
          const curStr = slot[fieldKey] || '07:00';
          let curH = parseInt(curStr.split(':')[0], 10) || 0;
          let curM = parseInt(curStr.split(':')[1], 10) || 0;

          const wheelWrap = document.createElement('div');
          wheelWrap.className = 'wheel-wrap';
          const highlight = document.createElement('div');
          highlight.className = 'wheel-highlight';
          wheelWrap.appendChild(highlight);

          const updateSlotTime = () => {
            const formatted = `${String(curH).padStart(2, '0')}:${String(curM).padStart(2, '0')}`;
            this._draft.planSlots[idx][fieldKey] = formatted;
            if (isStartOpen) btnStart.textContent = formatted;
            else {
              const bStop = row.querySelectorAll('.plan-time-btn')[1];
              if (bStop) bStop.textContent = formatted;
            }
            const updatedSlot = this._draft.planSlots[idx];
            tBadge.textContent = (updatedSlot.useStop && updatedSlot.stop)
              ? `${updatedSlot.start}–${updatedSlot.stop}`
              : updatedSlot.start;
          };


          const buildWheelCol = (maxVal, initialVal, onSelect) => {
            const col = document.createElement('div');
            col.className = 'wheel-col';
            const padTop = document.createElement('div'); padTop.className = 'wheel-pad';
            const padBot = document.createElement('div'); padBot.className = 'wheel-pad';
            col.appendChild(padTop);

            const items = [];
            for (let i = 0; i <= maxVal; i++) {
              const it = document.createElement('div');
              it.className = `wheel-item ${i === initialVal ? 'selected' : ''}`;
              it.style.cursor = 'pointer';
              it.textContent = String(i).padStart(2, '0');
              it.addEventListener('click', () => {
                items.forEach((el, k) => el.classList.toggle('selected', k === i));
                onSelect(i);
                updateSlotTime();
                col.scrollTo({ top: i * 42, behavior: 'smooth' });
              });
              col.appendChild(it);
              items.push(it);
            }
            col.appendChild(padBot);


            let scrollTimer;
            col.addEventListener('scroll', () => {
              const idxVal = Math.min(maxVal, Math.max(0, Math.round(col.scrollTop / 42)));
              items.forEach((el, k) => el.classList.toggle('selected', k === idxVal));
              clearTimeout(scrollTimer);
              scrollTimer = setTimeout(() => {
                onSelect(idxVal);
                updateSlotTime();
              }, 60);
            });

            requestAnimationFrame(() => { col.scrollTop = initialVal * 42; });
            return col;
          };

          const hourCol = buildWheelCol(23, curH, val => { curH = val; });
          const colon = document.createElement('div');
          colon.className = 'wheel-colon';
          colon.textContent = ':';
          const minCol = buildWheelCol(59, curM, val => { curM = val; });

          wheelWrap.append(hourCol, colon, minCol);
          bodyBox.appendChild(wheelWrap);
        }
      } else {
        const sunBox = document.createElement('div');
        sunBox.style.cssText = 'background:rgba(0,0,0,0.22); border-radius:10px; padding:8px; margin-bottom:8px; text-align:center;';
        const offVal = slot.sunOffset || 0;
        const sunVal = document.createElement('div');
        sunVal.style.cssText = 'font-size:13px; font-weight:700; color:#FFB43C; margin-bottom:4px;';
        sunVal.textContent = offVal === 0 ? 'Genau zum Ereignis (0 min)' : `${offVal > 0 ? '+' : ''}${offVal} Minuten`;
        const sunSlider = document.createElement('input');
        sunSlider.type = 'range';
        sunSlider.className = 'sun-slider';
        sunSlider.min = -180; sunSlider.max = 180; sunSlider.step = 5; sunSlider.value = offVal;
        sunSlider.addEventListener('input', e => {
          const val = Number(e.target.value);
          this._draft.planSlots[idx].sunOffset = val;
          sunVal.textContent = val === 0 ? 'Genau zum Ereignis (0 min)' : `${val > 0 ? '+' : ''}${val} Minuten`;
        });
        sunBox.append(sunVal, sunSlider);
        const limRow = document.createElement('div');
        limRow.style.cssText = 'display:flex; align-items:center; justify-content:space-between; gap:6px; margin-top:6px; padding-top:6px; border-top:1px solid rgba(255,255,255,0.08); font-size:11px;';
        const limLabel = document.createElement('label');
        limLabel.style.cssText = 'display:flex; align-items:center; gap:5px; color:rgba(255,255,255,0.8); cursor:pointer;';
        const limCb = document.createElement('input');
        limCb.type = 'checkbox';
        limCb.checked = Boolean(slot.limitEnabled);
        limCb.addEventListener('change', e => {
          this._draft.planSlots[idx].limitEnabled = e.target.checked;
          if (e.target.checked && !slot.limitTime) {
            this._draft.planSlots[idx].limitTime = sType === 'sunset' ? '21:30' : '07:00';
          }
          this._render();
        });
        limLabel.append(limCb, document.createTextNode('Zeitgrenze'));
        limRow.appendChild(limLabel);

        if (slot.limitEnabled) {
          const limCtrl = document.createElement('div');
          limCtrl.style.cssText = 'display:flex; align-items:center; gap:4px;';
          const limTypeSel = document.createElement('select');
          limTypeSel.className = 'ed-select';
          limTypeSel.style.cssText = 'width:auto; margin-bottom:0; padding:3px 6px; font-size:11px;';
          [
            { id: 'earliest', label: 'Frühestens' },
            { id: 'latest', label: 'Spätestens' }
          ].forEach(o => {
            const opt = document.createElement('option');
            opt.value = o.id;
            opt.textContent = o.label;
            if ((slot.limitType || 'earliest') === o.id) opt.selected = true;
            limTypeSel.appendChild(opt);
          });
          limTypeSel.addEventListener('change', e => { this._draft.planSlots[idx].limitType = e.target.value; });

          const limTimeInp = document.createElement('input');
          limTimeInp.type = 'time';
          limTimeInp.className = 'plan-time-input';
          limTimeInp.style.cssText = 'width:76px; padding:3px 4px; font-size:11px; flex:none;';
          limTimeInp.value = slot.limitTime || (sType === 'sunset' ? '21:30' : '07:00');
          limTimeInp.addEventListener('change', e => { this._draft.planSlots[idx].limitTime = e.target.value; });

          limCtrl.append(limTypeSel, limTimeInp);
          limRow.appendChild(limCtrl);
        }
        sunBox.appendChild(limRow);
        bodyBox.appendChild(sunBox);
      }

      // Eigenes Gerät & Gruppen-Auswahl pro Schaltpunkt
      // Optionaler Anzeigename für diesen Schaltpunkt
      const customNameInp = document.createElement('input');
      customNameInp.type = 'text';
      customNameInp.className = 'ed-input';
      customNameInp.style.cssText = 'padding: 7px 10px; font-size: 12px; margin-bottom: 6px; background: rgba(0,0,0,0.22);';
      customNameInp.placeholder = 'Optionaler Name (z. B. Heizung Küche)';
      customNameInp.value = slot.customName || '';
      customNameInp.addEventListener('input', e => {
        this._draft.planSlots[idx].customName = e.target.value;
      });
      bodyBox.appendChild(customNameInp);

      // Eigenes Gerät & Gruppen-Auswahl pro Schaltpunkt
      const currentEnts = (Array.isArray(slot.targetEntities) && slot.targetEntities.length > 0)
        ? slot.targetEntities
        : (slot.targetEntity ? [slot.targetEntity] : []);


      const selEnt = document.createElement('select');
      selEnt.className = 'ed-select';
      selEnt.style.marginBottom = '6px';
      targets.forEach(t => {
        const opt = document.createElement('option');
        opt.value = t.entity_id;
        opt.textContent = t.attributes.friendly_name || t.entity_id;
        if (t.entity_id === slot.targetEntity) opt.selected = true;
        selEnt.appendChild(opt);
      });
      selEnt.addEventListener('change', e => {
        const newPrim = e.target.value;
        const newDom = newPrim.split('.')[0];
        this._draft.planSlots[idx].targetEntity = newPrim;
        const kept = currentEnts.filter(id => id !== newPrim && id.split('.')[0] === newDom);
        this._draft.planSlots[idx].targetEntities = [newPrim, ...kept];
        const newActs = this._getActionsForEntity(newPrim);
        this._draft.planSlots[idx].actionId = newActs[0]?.id || '';
        this._draft.planSlots[idx].paramValue = newActs[0]?.default ?? null;
        this._render();
      });
      bodyBox.appendChild(selEnt);

      // Zusätzliche Geräte-Chips für diesen Schaltpunkt
      const extraIds = currentEnts.slice(1);
      if (extraIds.length > 0) {
        const chipsWrap = document.createElement('div');
        chipsWrap.className = 'extra-targets-wrap';
        extraIds.forEach(extId => {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'target-chip';
          const friendly = this._hass?.states[extId]?.attributes?.friendly_name || extId;
          chip.textContent = `${friendly} ✕`;
          chip.addEventListener('click', () => {
            this._draft.planSlots[idx].targetEntities = currentEnts.filter(id => id !== extId);
            this._render();
          });
          chipsWrap.appendChild(chip);
        });
        bodyBox.appendChild(chipsWrap);
      }

      const primDom = (slot.targetEntity || '').split('.')[0];
      const sameDomCandidates = targets.filter(
        t => t.entity_id.split('.')[0] === primDom && !currentEnts.includes(t.entity_id)
      );
      if (sameDomCandidates.length > 0) {
        const addSel = document.createElement('select');
        addSel.className = 'add-target-select';
        addSel.style.marginBottom = '6px';
        const ph = document.createElement('option');
        ph.value = '';
        ph.textContent = '+ Weiteres Gerät zu diesem Schaltpunkt...';
        addSel.appendChild(ph);
        sameDomCandidates.forEach(c => {
          const opt = document.createElement('option');
          opt.value = c.entity_id;
          opt.textContent = c.attributes.friendly_name || c.entity_id;
          addSel.appendChild(opt);
        });
        addSel.addEventListener('change', e => {
          if (!e.target.value) return;
          this._draft.planSlots[idx].targetEntities = [...currentEnts, e.target.value];
          this._render();
        });
        bodyBox.appendChild(addSel);
      }

      // Aktion & optionaler Schieberegler für genau dieses Gerät
      const slotActions = this._getActionsForEntity(slot.targetEntity);
      const selSlotAct = document.createElement('select');
      selSlotAct.className = 'ed-select';
      selSlotAct.style.marginBottom = '0';
      slotActions.forEach(a => {
        const opt = document.createElement('option');
        opt.value = a.id;
        opt.textContent = a.label;
        if (a.id === slot.actionId) opt.selected = true;
        selSlotAct.appendChild(opt);
      });
      selSlotAct.addEventListener('change', e => {
        this._draft.planSlots[idx].actionId = e.target.value;
        const found = slotActions.find(a => a.id === e.target.value);
        this._draft.planSlots[idx].paramValue = found?.default ?? null;
        this._render();
      });
      bodyBox.appendChild(selSlotAct);

      const curSlotActObj = slotActions.find(a => a.id === slot.actionId) || slotActions[0];
      if (curSlotActObj?.param) {
        const pWrap = document.createElement('div');
        pWrap.style.cssText = 'margin-top:8px; padding-top:6px; border-top:1px solid rgba(255,255,255,0.08);';
        const pHead = document.createElement('div');
        pHead.className = 'param-head';
        const pTitle = document.createElement('span');
        pTitle.textContent = curSlotActObj.label;
        const pValSpan = document.createElement('span');
        pValSpan.className = 'param-val';
        const curV = slot.paramValue ?? curSlotActObj.default;
        pValSpan.textContent = `${curV} ${curSlotActObj.unit || ''}`;
        pHead.append(pTitle, pValSpan);

        const pSl = document.createElement('input');
        pSl.type = 'range';
        pSl.className = 'param-slider';
        pSl.min = curSlotActObj.min;
        pSl.max = curSlotActObj.max;
        pSl.step = curSlotActObj.step;
        pSl.value = curV;
        pSl.addEventListener('input', e => {
          this._draft.planSlots[idx].paramValue = Number(e.target.value);
          pValSpan.textContent = `${e.target.value} ${curSlotActObj.unit || ''}`;
        });
        pWrap.append(pHead, pSl);
        bodyBox.appendChild(pWrap);
      }

      cardBox.appendChild(bodyBox);
      modal.appendChild(cardBox);
    });

    const addSlotBtn = document.createElement('button');
    addSlotBtn.type = 'button';
    addSlotBtn.className = 'plan-add-btn';
    addSlotBtn.textContent = '+ Weiteren Schaltpunkt / Gerät hinzufügen';
    addSlotBtn.addEventListener('click', () => {
      const lastSlot = d.planSlots[d.planSlots.length - 1] || {};
      const nextTarget = lastSlot.targetEntity || targets[0]?.entity_id || '';
      const acts = this._getActionsForEntity(nextTarget);
      this._draft.planSlots.push({
        slotType: 'fixed',
        start: '18:00',
        stop: '22:00',
        useStop: false,
        sunOffset: 0,
        limitEnabled: false,
        limitType: 'earliest',
        limitTime: '07:00',
        customName: '',
        targetEntity: nextTarget,
        targetEntities: nextTarget ? [nextTarget] : [],
        actionId: acts[0]?.id || '',
        paramValue: acts[0]?.default ?? null
      });
      this._draft.expandedSlotIdx = this._draft.planSlots.length - 1;
      this._render();
    });

    modal.appendChild(addSlotBtn);

    const actionsRow = document.createElement('div');
    actionsRow.className = 'ed-actions';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'ed-btn cancel';
    cancelBtn.textContent = 'Abbrechen';
    cancelBtn.addEventListener('click', () => this._closeEditor());

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'ed-btn save';
    saveBtn.textContent = 'Fertig';
    saveBtn.addEventListener('click', () => this._saveDraft());

    actionsRow.append(cancelBtn, saveBtn);
    modal.appendChild(actionsRow);
    overlay.appendChild(modal);
    return overlay;
  }

  getCardSize() { return 5; }
}

class GlassRoomSchedulerCardEditor extends HTMLElement {
  constructor() {
    super();
    this._config = {};
    this._hass = null;
  }

  setConfig(config) {
    this._config = { ...config };
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
  }
  _fireChanged(newConfig) {
    this._config = newConfig;
    this.dispatchEvent(new CustomEvent('config-changed', {
      detail: { config: newConfig },
      bubbles: true,
      composed: true
    }));
  }

  _render() {
    if (!this._config) return;
    const c = this._config;
    const incStr = Array.isArray(c.include) ? c.include.join(', ') : '';
    const excStr = Array.isArray(c.exclude) ? c.exclude.join(', ') : '';

    this.innerHTML = `
      <style>
        .gse-wrap { display: flex; flex-direction: column; gap: 14px; padding: 8px 0; font-family: inherit; }
        .gse-row { display: flex; flex-direction: column; gap: 4px; }
        .gse-row-inline { display: flex; align-items: center; justify-content: space-between; }
        .gse-lbl { font-size: 12px; font-weight: 600; opacity: 0.8; }
        .gse-inp { padding: 8px 10px; border-radius: 8px; border: 1px solid var(--divider-color, #444); background: var(--card-background-color, #1c1c1c); color: var(--primary-text-color, #fff); font-size: 14px; }
        .gse-hint { font-size: 11px; opacity: 0.6; }
      </style>
      <div class="gse-wrap">
        <div class="gse-row">
          <label class="gse-lbl">Kartentitel</label>
          <input id="gse-title" class="gse-inp" type="text" value="${c.title || 'Raum-Schaltuhren'}">
        </div>
        <div class="gse-row">
          <label class="gse-lbl">Tag / Profil (optional, z. B. ferien)</label>
          <input id="gse-tag" class="gse-inp" type="text" placeholder="Leer lassen für alle ungetaggten Uhren" value="${c.tag || ''}">
        </div>
        <div class="gse-row">
          <label class="gse-lbl">Kartenhöhe (z. B. 624px oder auto)</label>
          <input id="gse-height" class="gse-inp" type="text" value="${c.height || '624px'}">
        </div>
        <div class="gse-row-inline">
          <label class="gse-lbl">Akzentfarbe</label>
          <input id="gse-color" type="color" style="width:44px; height:32px; border:none; background:none; cursor:pointer;" value="${c.accent_color || '#0A84FF'}">
        </div>
        <div class="gse-row-inline">
          <label class="gse-lbl">Transparenter Hintergrund</label>
          <input id="gse-transp" type="checkbox" style="width:20px; height:20px; cursor:pointer;" ${c.transparent ? 'checked' : ''}>
        </div>
        <div class="gse-row-inline">
          <label class="gse-lbl">Master-Schalter im Kartenkopf</label>
          <input id="gse-header-toggle" type="checkbox" style="width:20px; height:20px; cursor:pointer;" ${c.show_header_toggle ? 'checked' : ''}>
        </div>
        <div class="gse-row">
          <label class="gse-lbl">Erlaubte Domains / Entitäten (include)</label>
          <input id="gse-include" class="gse-inp" type="text" value="${incStr}">
          <span class="gse-hint">Kommagetrennt, z. B.: cover, climate, light, *wohnzimmer*</span>
        </div>
        <div class="gse-row">
          <label class="gse-lbl">Ausgeschlossene Entitäten (exclude)</label>
          <input id="gse-exclude" class="gse-inp" type="text" value="${excStr}">
        </div>
      </div>
    `;

    this.querySelector('#gse-title')?.addEventListener('change', e => this._fireChanged({ ...this._config, title: e.target.value }));
    this.querySelector('#gse-tag')?.addEventListener('change', e => this._fireChanged({ ...this._config, tag: e.target.value.trim().toLowerCase() }));
    this.querySelector('#gse-height')?.addEventListener('change', e => this._fireChanged({ ...this._config, height: e.target.value || '624px' }));
    this.querySelector('#gse-color')?.addEventListener('change', e => this._fireChanged({ ...this._config, accent_color: e.target.value }));
    this.querySelector('#gse-transp')?.addEventListener('change', e => this._fireChanged({ ...this._config, transparent: e.target.checked }));
    this.querySelector('#gse-header-toggle')?.addEventListener('change', e => this._fireChanged({ ...this._config, show_header_toggle: e.target.checked }));
    this.querySelector('#gse-include')?.addEventListener('change', e => {
      const list = e.target.value.split(',').map(s => s.trim()).filter(Boolean);
      this._fireChanged({ ...this._config, include: list });
    });
    this.querySelector('#gse-exclude')?.addEventListener('change', e => {
      const list = e.target.value.split(',').map(s => s.trim()).filter(Boolean);
      this._fireChanged({ ...this._config, exclude: list });
    });
  }
}

customElements.define('glass-room-scheduler-card', GlassRoomSchedulerCard);
customElements.define('glass-room-scheduler-card-editor', GlassRoomSchedulerCardEditor);

window.customCards = window.customCards || [];
window.customCards.push({
  type: 'glass-room-scheduler-card',
  name: 'Glass Room Scheduler Card',
  description: 'Raum-Schaltuhren im iOS-Glasmorphism-Stil mit mehreren verschiedenen Geräten pro Uhr.',
  preview: true
});

