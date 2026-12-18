class GlassSchedulerCard extends HTMLElement {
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
      title: config.title || 'Schaltuhren',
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
    if (this._hass) this._render();
  }


  static getConfigElement() {
    return document.createElement('glass-scheduler-card-editor');
  }

  static getStubConfig() {
    return {
      title: 'Schaltuhren',
      height: '624px',
      transparent: false,
      accent_color: '#0A84FF',
      include: ['cover', 'light', 'switch', 'climate']
    };
  }



  set hass(hass) {
    this._hass = hass;
    if (!this._config || this._draft) return;

    const schedules = this._getSchedules();
    const hash = 'render:' + schedules.map(s => `${s.entity_id}:${s.state}:${s.attributes.friendly_name}:${JSON.stringify(s.attributes.weekdays)}:${JSON.stringify(s.attributes.timeslots)}:${s.attributes.next_trigger}`).join('|');

    if (hash !== this._renderedHash) {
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
        const schedTags = Array.isArray(rawTags)
          ? rawTags.map(t => String(t).trim().toLowerCase())
          : (rawTags ? [String(rawTags).trim().toLowerCase()] : []);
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
    const weekdays = attr.weekdays || ['daily'];
    const activeDays = this._weekdaysToArray(weekdays);

    const isMultiSlot = rawSlots.length > 1 || (typeof rawSlots[0] === 'string' && rawSlots[0].includes(' - '));

    let planSlots = [];
    let planNoStop = false;
    if (rawSlots.length > 0) {
      let i = 0;
      while (i < rawSlots.length) {
        const s = rawSlots[i];
        const rawS = typeof s === 'string' ? s.split(' - ')[0].trim() : String(s?.start || '');
        const rawE = typeof s === 'string' ? (s.split(' - ')[1] || '').trim() : String(s?.stop || '');
        const act = (typeof s === 'object' && s !== null && Array.isArray(s.actions) && s.actions[0])
          ? s.actions[0]
          : (rawActions[i] || rawActions[0] || {});

        if (!rawE) planNoStop = true;

        const lowerS = rawS.toLowerCase();
        const isSun = lowerS.includes('sunrise') || lowerS.includes('sunset');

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
            sunOffset,
            limitEnabled,
            limitType,
            limitTime,
            service: act.service || '',
            serviceData: act.service_data || act.data || {}
          });
        } else {
          const start = /^\d{1,2}:\d{2}/.test(rawS) ? rawS.slice(0, 5) : '07:00';
          const stop = /^\d{1,2}:\d{2}/.test(rawE) ? rawE.slice(0, 5) : '16:00';
          planSlots.push({
            slotType: 'fixed',
            start,
            stop,
            sunOffset: 0,
            limitEnabled: false,
            limitType: 'earliest',
            limitTime: '07:00',
            service: act.service || '',
            serviceData: act.service_data || act.data || {}
          });
        }
        i += 1;
      }
    }

    const firstSlot = rawSlots[0];
    const slotObj = (typeof firstSlot === 'object' && firstSlot !== null) ? firstSlot : {};
    const firstAction = (Array.isArray(slotObj.actions) && slotObj.actions[0]) ? slotObj.actions[0] : (rawActions[0] || {});

    let rawStart = (typeof firstSlot === 'string')
      ? firstSlot.split(' - ')[0].trim()
      : (slotObj.start ?? attr.start ?? attr.time ?? null);

    let timeMode = isMultiSlot ? 'plan' : 'fixed';
    let hour = 8;
    let minute = 0;
    let sunOffset = 0;

    if (!isMultiSlot && typeof rawStart === 'string' && rawStart.length > 0) {
      const lower = rawStart.toLowerCase();
      if (lower.includes('sunrise')) {
        timeMode = 'sunrise';
        sunOffset = this._parseOffsetMinutes(lower);
      } else if (lower.includes('sunset')) {
        timeMode = 'sunset';
        sunOffset = this._parseOffsetMinutes(lower);
      } else if (rawStart.includes(':')) {
        const parts = rawStart.split(':');
        hour = parseInt(parts[0], 10) || 0;
        minute = parseInt(parts[1], 10) || 0;
      }
    } else if (!isMultiSlot && attr.next_trigger) {
      const dt = new Date(attr.next_trigger);
      if (!isNaN(dt.getTime())) {
        hour = dt.getHours();
        minute = dt.getMinutes();
      }
    }

    const slotActions = Array.isArray(slotObj.actions) ? slotObj.actions : [];
    const collectedEntities = Array.from(new Set([
      ...slotActions.map(a => a?.entity_id).filter(Boolean),
      ...rawActions.map(a => a?.entity_id).filter(Boolean),
      ...(Array.isArray(attr.entities) ? attr.entities : [])
    ]));
    const targetEntity = collectedEntities[0] || '';

    return {
      entity_id: stateObj.entity_id,
      name: (attr.friendly_name || stateObj.entity_id.replace('switch.schedule_', '')).replace(/^Scheduler\s+/i, ''),
      enabled: stateObj.state === 'on' || stateObj.state === 'triggered',
      isTriggered: stateObj.state === 'triggered',
      repeatType: attr.repeat_type || 'repeat',
      timeMode,
      hour,
      minute,
      sunOffset,
      activeDays,
      targetEntity,
      targetEntities: collectedEntities.length > 0 ? collectedEntities : (targetEntity ? [targetEntity] : []),
      service: firstAction.service || '',
      serviceData: firstAction.service_data || firstAction.data || {},
      planSlots,
      planNoStop,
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

  _formatActionBadge(parsed) {
    const targetState = this._hass?.states[parsed.targetEntity];
    const baseName = targetState?.attributes?.friendly_name || parsed.targetEntity;
    const extraCount = Array.isArray(parsed.targetEntities) && parsed.targetEntities.length > 1
      ? parsed.targetEntities.length - 1
      : 0;
    const targetName = extraCount > 0 ? `${baseName} (+${extraCount})` : baseName;
    if (parsed.timeMode === 'plan' && parsed.planSlots.length > 0) {
      return `${targetName} • ${parsed.planSlots.length} Zeitabschnitte`;
    }

    const srv = parsed.service.split('.').pop();
    const d = parsed.serviceData || {};

    let actionText = srv;
    if (srv === 'open_cover') actionText = 'Öffnen';
    else if (srv === 'close_cover') actionText = 'Schließen';
    else if (srv === 'stop_cover') actionText = 'Stopp';
    else if (srv === 'set_cover_position') actionText = `Position ${d.position ?? ''}%`;
    else if (srv === 'set_cover_tilt_position') actionText = `Lamelle ${d.tilt_position ?? ''}%`;
    else if (srv === 'turn_on') actionText = d.brightness_pct ? `Ein (${d.brightness_pct}%)` : 'Einschalten';
    else if (srv === 'turn_off') actionText = 'Ausschalten';
    else if (srv === 'set_temperature') actionText = `${d.temperature ?? ''} °C${d.hvac_mode ? ' • ' + d.hvac_mode : ''}`;
    else if (srv === 'set_hvac_mode') actionText = `Modus: ${d.hvac_mode ?? ''}`;
    else if (srv === 'set_value') actionText = `Wert: ${d.value ?? ''}`;
    else if (srv === 'select_option') actionText = `Auswahl: ${d.option ?? ''}`;
    else if (srv === 'set_percentage') actionText = `Stufe ${d.percentage ?? ''}%`;
    else if (srv === 'media_play') actionText = 'Abspielen';
    else if (srv === 'media_pause') actionText = 'Pause';
    else if (srv === 'media_stop') actionText = 'Stopp';
    else if (parsed.targetEntity.startsWith('scene.')) actionText = 'Szene aktivieren';
    else if (parsed.targetEntity.startsWith('script.')) actionText = 'Skript starten';

    return `${targetName} • ${actionText}`;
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
      return [
        { id: 'cover.open_cover', label: 'Öffnen', param: null },
        { id: 'cover.close_cover', label: 'Schließen', param: null },
        { id: 'cover.set_cover_position', label: 'Position (%)', param: 'position', min: 0, max: 100, step: 5, default: 50, unit: '%' },
        { id: 'cover.set_cover_tilt_position', label: 'Lamelle (%)', param: 'tilt_position', min: 0, max: 100, step: 5, default: 50, unit: '%' }
      ];
    }
    if (domain === 'light') {
      return [
        { id: 'light.turn_on', label: 'Einschalten', param: 'brightness_pct', min: 5, max: 100, step: 5, default: 100, unit: '%', optional: true },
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
      return [
        { id: 'climate.set_temperature', label: 'Soll-Temperatur (°C)', param: 'temperature', min: 16, max: 30, step: 0.5, default: 21, unit: '°C' },
        { id: 'climate.set_hvac_mode_cool', label: 'Kühlen', service: 'climate.set_hvac_mode', fixedData: { hvac_mode: 'cool' } },
        { id: 'climate.set_hvac_mode_heat', label: 'Heizen', service: 'climate.set_hvac_mode', fixedData: { hvac_mode: 'heat' } },
        { id: 'climate.set_hvac_mode_off', label: 'Ausschalten', service: 'climate.set_hvac_mode', fixedData: { hvac_mode: 'off' } }
      ];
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
    if (domain === 'scene') {
      return [{ id: 'scene.turn_on', label: 'Szene aktivieren', param: null }];
    }
    if (domain === 'script') {
      return [{ id: 'script.turn_on', label: 'Skript starten', param: null }];
    }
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
    if (stateObj) {
      const parsed = this._parseSchedule(stateObj);
      const targetEntity = parsed.targetEntity || (targets[0]?.entity_id || '');
      const actions = this._getActionsForEntity(targetEntity);

      const matchAct = (srv, sData) => {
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

      const singleMatch = matchAct(parsed.service, parsed.serviceData);
      const draftPlanSlots = (parsed.planSlots || []).map(sl => {
        const m = matchAct(sl.service, sl.serviceData);
        return {
          slotType: sl.slotType || 'fixed',
          start: sl.start || '07:00',
          stop: sl.stop || '16:00',
          sunOffset: sl.sunOffset || 0,
          limitEnabled: sl.limitEnabled || false,
          limitType: sl.limitType || 'earliest',
          limitTime: sl.limitTime || '07:00',
          actionId: m.actionId,
          paramValue: m.paramValue
        };
      });

      if (draftPlanSlots.length === 0) {
        const firstAct = actions[0] || {};
        draftPlanSlots.push({
          slotType: 'fixed', start: '07:00', stop: '16:00',
          sunOffset: 0, limitEnabled: false, limitType: 'earliest', limitTime: '07:00',
          actionId: firstAct.id || '', paramValue: firstAct.default ?? null
        });
      }

      let detectedPreset = 'custom';
      if (parsed.repeatType === 'single') {
        detectedPreset = 'once';
      } else if (parsed.activeDays.every(Boolean)) {
        detectedPreset = 'daily';
      } else if (parsed.activeDays.slice(0, 5).every(Boolean) && !parsed.activeDays[5] && !parsed.activeDays[6]) {
        detectedPreset = 'workdays';
      } else if (!parsed.activeDays.slice(0, 5).some(Boolean) && parsed.activeDays[5] && parsed.activeDays[6]) {
        detectedPreset = 'weekend';
      }

      this._draft = {
        isNew: false,
        entity_id: parsed.entity_id,
        name: parsed.name,
        timeMode: parsed.timeMode,
        hour: parsed.hour,
        minute: parsed.minute,
        sunOffset: parsed.sunOffset,
        activeDays: [...parsed.activeDays],
        repeatPreset: detectedPreset,
        targetEntity,
        targetEntities: Array.isArray(parsed.targetEntities) && parsed.targetEntities.length > 0 ? [...parsed.targetEntities] : (targetEntity ? [targetEntity] : []),
        actionId: singleMatch.actionId,
        paramValue: singleMatch.paramValue,
        planNoStop: parsed.planNoStop || false,
        planSlots: draftPlanSlots
      };
    } else {
      const defaultTarget = targets[0]?.entity_id || '';
      const actions = this._getActionsForEntity(defaultTarget);
      const firstAct = actions[0] || {};
      this._draft = {
        isNew: true,

        entity_id: null,
        name: '',
        timeMode: 'fixed',
        hour: 7,
        minute: 30,
        sunOffset: 0,
        activeDays: [true, true, true, true, true, false, false],
        repeatPreset: 'workdays',
        targetEntity: defaultTarget,
        targetEntities: defaultTarget ? [defaultTarget] : [],
        actionId: firstAct.id || '',
        paramValue: firstAct.default ?? null,
        planNoStop: false,
        planSlots: [
          { slotType: 'fixed', start: '07:00', stop: '16:00', sunOffset: 0, limitEnabled: false, limitType: 'earliest', limitTime: '07:00', actionId: firstAct.id || '', paramValue: firstAct.default ?? null },
          { slotType: 'fixed', start: '16:00', stop: '21:00', sunOffset: 0, limitEnabled: false, limitType: 'earliest', limitTime: '07:00', actionId: firstAct.id || '', paramValue: firstAct.default ?? null }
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

    const actions = this._getActionsForEntity(d.targetEntity);
    const activeEntities = (Array.isArray(d.targetEntities) && d.targetEntities.length > 0)
      ? d.targetEntities
      : (d.targetEntity ? [d.targetEntity] : []);

    const buildActionsList = (actionId, paramVal) => {
      const actObj = actions.find(a => a.id === actionId) || actions[0];
      const realService = actObj?.service || actObj?.id || 'homeassistant.turn_on';
      const serviceData = { ...(actObj?.fixedData || {}) };
      if (actObj?.param && paramVal !== null && paramVal !== '') {
        serviceData[actObj.param] = Number(paramVal);
      }
      return activeEntities.map(entId => ({
        entity_id: entId,
        service: realService,
        service_data: { ...serviceData }
      }));
    };

    let timeslotsPayload = [];
    if (d.timeMode === 'plan') {
      d.planSlots.forEach(sl => {
        const slotActsList = buildActionsList(sl.actionId, sl.paramValue);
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
          if (!d.planNoStop && !isTurnOffAction) {
            slotObj.stop = sl.stop === '00:00' ? '23:59:59' : (sl.stop.length === 5 ? `${sl.stop}:00` : sl.stop);
          }
          timeslotsPayload.push(slotObj);
        }
      });
    } else {
      let startStr = `${String(d.hour).padStart(2, '0')}:${String(d.minute).padStart(2, '0')}:00`;
      if (d.timeMode === 'sunrise' || d.timeMode === 'sunset') {
        startStr = this._formatSunTimeString(d.timeMode, d.sunOffset);
      }
      timeslotsPayload = [
        {
          start: startStr,
          actions: buildActionsList(d.actionId, d.paramValue)
        }
      ];
    }


    const weekdays = d.repeatPreset === 'once' ? ['daily'] : this._arrayToWeekdays(d.activeDays);
    const targetName = this._hass.states[d.targetEntity]?.attributes?.friendly_name || d.targetEntity;
    const firstActLabel = (actions.find(a => a.id === d.actionId) || actions[0])?.label || '';
    const finalName = d.name.trim() || (d.timeMode === 'plan' ? `${targetName} (Zeitplan)` : `${targetName} (${firstActLabel})`);

    const cardTag = (this._config.tag || '').trim().toLowerCase();
    const existingRawTags = !d.isNew ? this._hass.states[d.entity_id]?.attributes?.tags : null;
    const existingTags = Array.isArray(existingRawTags)
      ? existingRawTags.map(t => String(t).trim().toLowerCase())
      : (existingRawTags ? [String(existingRawTags).trim().toLowerCase()] : []);
    const finalTags = cardTag
      ? Array.from(new Set([...existingTags, cardTag]))
      : existingTags;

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
        const wasDisabled = this._hass.states[d.entity_id]?.state === 'off';
        const oldIds = new Set(Object.keys(this._hass.states).filter(id => id.startsWith('switch.schedule_')));

        await this._hass.callService('scheduler', 'remove', {
          entity_id: d.entity_id
        });
        await this._hass.callService('scheduler', 'add', payload);

        if (wasDisabled) {
          setTimeout(() => {
            const createdId = Object.keys(this._hass.states).find(
              id => id.startsWith('switch.schedule_') && !oldIds.has(id)
            );
            if (createdId) {
              this._hass.callService('switch', 'turn_off', { entity_id: createdId });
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
      alert(`Fehler beim Speichern des Zeitplans:\n${err?.message || JSON.stringify(err)}`);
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



  _toggleSchedule(entityId, e) {
    e.stopPropagation();
    if (!this._hass) return;
    this._hass.callService('switch', 'toggle', { entity_id: entityId });
  }
  _getStyles() {
    return `
      :host { display: block; height: 100%; min-height: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #fff; user-select: none; }
      * { box-sizing: border-box; }
      .card {
        position: relative; border-radius: 24px; height: ${this._config.height}; min-height: 0;
        display: flex; flex-direction: column; overflow: hidden;
        ${this._config.transparent
          ? 'background: transparent; box-shadow: none; padding: 0;'
          : 'background: linear-gradient(180deg, rgba(32, 37, 48, 0.85) 0%, rgba(20, 24, 34, 0.92) 100%); backdrop-filter: blur(24px); box-shadow: inset 0 1px 0 0 rgba(255,255,255,0.16), inset 0 0 0 1px rgba(255,255,255,0.05), 0 12px 30px rgba(0,0,0,0.45); padding: 16px;'}
      }
      .header { display: flex; align-items: center; justify-content: space-between; padding: 2px 4px 14px 6px; flex-shrink: 0; }
      .filter-bar {
        display: flex; flex-wrap: wrap; align-items: center; flex-shrink: 0; gap: 6px;
        padding: 2px 2px 10px 2px; margin-bottom: 6px;
      }
      .filter-bar::-webkit-scrollbar { display: none; }
      .filter-pill {
        display: inline-flex; align-items: center; justify-content: center;
        flex-shrink: 0; height: 28px; padding: 0 12px; border-radius: 999px;
        font-size: 12px; font-weight: 600; line-height: 1; white-space: nowrap;
        background: rgba(255,255,255,0.07); border: 1px solid rgba(255,255,255,0.1);
        color: rgba(255,255,255,0.8); cursor: pointer; transition: all 0.15s ease;
      }
      .filter-pill.active {
        background: ${this._config.accent_color}; border-color: ${this._config.accent_color};
        color: #fff; box-shadow: 0 3px 10px rgba(10,132,255,0.35);
      }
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
        padding: 3px 8px; border-radius: 8px;
        font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px;
        line-height: 1.1; white-space: nowrap;
        background: ${this._config.accent_color}26; border: 1px solid ${this._config.accent_color}66;
        color: ${this._config.accent_color};
      }
      .add-btn {
        width: 36px; height: 36px; border-radius: 50%; border: none; color: #fff; font-size: 22px; cursor: pointer;
        background: linear-gradient(180deg, rgba(255,255,255,0.14) 0%, rgba(255,255,255,0.04) 100%);
        box-shadow: inset 0 1px 0 0 rgba(255,255,255,0.25), 0 4px 10px rgba(0,0,0,0.35);
        display: flex; align-items: center; justify-content: center;
      }
      .add-btn:hover { background: ${this._config.accent_color}; }
      .list { flex: 1 1 auto; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; padding: 2px 2px 8px 2px; scrollbar-width: none; }
      .list::-webkit-scrollbar { display: none; }
      .alarm-item {
        display: flex; align-items: center; justify-content: space-between; padding: 14px 18px; border-radius: 20px;
        background: linear-gradient(180deg, rgba(255,255,255,0.06) 0%, rgba(255,255,255,0.015) 100%);
        box-shadow: inset 0 1px 0 0 rgba(255,255,255,0.18), inset 0 0 0 1px rgba(255,255,255,0.05), 0 8px 20px -4px rgba(0,0,0,0.45);
        cursor: pointer;
        flex-shrink: 0;
      }

      .alarm-item.disabled { opacity: 0.55; }
      .alarm-name { font-size: 13px; font-weight: 500; color: rgba(255,255,255,0.72); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .alarm-name-text { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
      .alarm-time { font-size: 34px; font-weight: 600; line-height: 1.05; display: flex; align-items: center; gap: 8px; }
      .sun-badge { font-size: 18px; font-weight: 500; color: #FFD60A; }
      .alarm-days { display: flex; gap: 6px; margin-top: 2px; }
      .day-char { font-size: 11px; font-weight: 700; color: rgba(255,255,255,0.25); }
      .day-char.active { color: ${this._config.accent_color}; text-shadow: 0 0 8px rgba(10,132,255,0.5); }
      .alarm-sub { font-size: 12px; color: rgba(255,255,255,0.55); margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .switch { position: relative; width: 50px; height: 30px; flex-shrink: 0; }
      .switch input { opacity: 0; width: 0; height: 0; }
      .slider { position: absolute; inset: 0; border-radius: 30px; background: rgba(255,255,255,0.14); box-shadow: inset 0 1px 3px rgba(0,0,0,0.5); transition: 0.25s; cursor: pointer; }
      .slider::before { content: ""; position: absolute; height: 24px; width: 24px; left: 3px; bottom: 3px; border-radius: 50%; background: #fff; box-shadow: 0 2px 6px rgba(0,0,0,0.4); transition: 0.25s; }
      input:checked + .slider { background: ${this._config.accent_color}; box-shadow: 0 0 12px rgba(10,132,255,0.5); }
      input:checked + .slider::before { transform: translateX(20px); }
      .editor-overlay {
        position: fixed; inset: 0; z-index: 9999;
        background: rgba(10, 12, 18, 0.68);
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        display: flex; align-items: center; justify-content: center;
        padding: 20px;
        animation: popFade 0.18s ease;
      }
      .editor-modal {
        width: 100%; max-width: 440px; max-height: 92%;
        background: linear-gradient(180deg, rgba(34, 39, 51, 0.96) 0%, rgba(20, 24, 34, 0.98) 100%);
        border-radius: 26px; padding: 22px;
        box-shadow:
          inset 0 1px 0 0 rgba(255, 255, 255, 0.22),
          inset 0 0 0 1px rgba(255, 255, 255, 0.06),
          0 24px 60px rgba(0, 0, 0, 0.75);
        display: flex; flex-direction: column;
        overflow-y: auto; scrollbar-width: none;
        animation: popZoom 0.2s cubic-bezier(0.16, 1, 0.3, 1);
      }
      .editor-modal::-webkit-scrollbar { display: none; }
      @keyframes popFade { from { opacity: 0; } to { opacity: 1; } }
      @keyframes popZoom { from { opacity: 0; transform: scale(0.94) translateY(8px); } to { opacity: 1; transform: scale(1) translateY(0); } }
      .ed-top { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
      .ed-title { font-size: 16px; font-weight: 600; }
      .ed-top-actions { display: flex; align-items: center; gap: 6px; }
      .act-pill-btn { background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.18); color: #fff; border-radius: 10px; padding: 5px 9px; font-size: 12px; font-weight: 500; cursor: pointer; transition: all 0.15s ease; }
      .act-pill-btn:hover { background: rgba(255,255,255,0.18); }
      .act-pill-btn.success { background: rgba(50,215,75,0.22); border-color: rgba(50,215,75,0.5); color: #32D74B; }
      .del-btn { background: rgba(255,69,58,0.18); border: 1px solid rgba(255,69,58,0.4); color: #FF453A; border-radius: 10px; padding: 5px 10px; font-size: 12px; cursor: pointer; }
      .ed-input { width: 100%; background: rgba(255,255,255,0.07); border: 1px solid rgba(255,255,255,0.1); border-radius: 12px; padding: 10px 12px; color: #fff; font-size: 14px; margin-bottom: 14px; outline: none; }
      .mode-tabs { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; background: rgba(255,255,255,0.06); padding: 4px; border-radius: 12px; margin-bottom: 14px; }
      .mode-tab { border: none; background: transparent; color: rgba(255,255,255,0.65); padding: 7px 4px; border-radius: 9px; font-size: 12px; font-weight: 600; cursor: pointer; }
      .mode-tab.active { background: ${this._config.accent_color}; color: #fff; }
      .wheel-box { position: relative; display: flex; justify-content: center; align-items: center; height: 144px; margin-bottom: 14px; background: rgba(255,255,255,0.03); border-radius: 16px; overflow: hidden; }
      .wheel-highlight { position: absolute; left: 12px; right: 12px; height: 40px; background: rgba(255,255,255,0.09); border-radius: 10px; pointer-events: none; }
      .wheel-col { width: 72px; height: 144px; overflow-y: scroll; scroll-snap-type: y mandatory; scrollbar-width: none; text-align: center; z-index: 2; }
      .wheel-col::-webkit-scrollbar { display: none; }
      .wheel-pad { height: 52px; }
      .wheel-item { height: 40px; line-height: 40px; font-size: 24px; font-weight: 600; color: rgba(255,255,255,0.35); scroll-snap-align: center; cursor: pointer; }
      .wheel-item.selected { color: #fff; font-size: 28px; }
      .wheel-sep { font-size: 26px; font-weight: 700; margin: 0 6px; z-index: 2; }
      .sun-offset-box { display: flex; align-items: center; justify-content: space-between; height: 144px; background: rgba(255,255,255,0.03); border-radius: 16px; padding: 0 24px; margin-bottom: 14px; }
      .offset-btn { width: 38px; height: 38px; border-radius: 12px; border: none; background: rgba(255,255,255,0.1); color: #fff; font-size: 18px; font-weight: 700; cursor: pointer; }
      .offset-val { font-size: 18px; font-weight: 600; text-align: center; }
      .offset-hint { font-size: 11px; color: rgba(255,255,255,0.55); text-align: center; }
      .sec-label { font-size: 11px; font-weight: 700; letter-spacing: 0.6px; color: rgba(255,255,255,0.5); text-transform: uppercase; margin: 6px 0 8px 2px; }
      .preset-row { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-bottom: 10px; }
      .preset-btn { border: none; background: rgba(255,255,255,0.07); color: rgba(255,255,255,0.8); padding: 7px 4px; border-radius: 16px; font-size: 11px; font-weight: 600; cursor: pointer; }
      .preset-btn.active { background: ${this._config.accent_color}; color: #fff; }
      .days-row { display: flex; justify-content: space-between; margin-bottom: 14px; }
      .day-circle { width: 36px; height: 36px; border-radius: 50%; border: none; background: rgba(255,255,255,0.07); color: rgba(255,255,255,0.7); font-size: 13px; font-weight: 700; cursor: pointer; }
      .day-circle.active { background: ${this._config.accent_color}; color: #fff; box-shadow: 0 0 10px rgba(10,132,255,0.45); }
      .ed-select { width: 100%; background: #232834; border: 1px solid rgba(255,255,255,0.12); border-radius: 12px; padding: 10px 12px; color: #fff; font-size: 13px; margin-bottom: 10px; outline: none; }
      .extra-targets-wrap { display: flex; flex-wrap: wrap; gap: 6px; margin: -2px 0 10px 0; }
      .target-chip {
        display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border-radius: 999px;
        font-size: 12px; font-weight: 600; background: ${this._config.accent_color}26;
        border: 1px solid ${this._config.accent_color}70; color: #fff; cursor: pointer;
      }
      .target-chip:hover { background: rgba(255,69,58,0.22); border-color: rgba(255,69,58,0.5); }
      .add-target-select {
        width: 100%; background: rgba(255,255,255,0.04); border: 1px dashed rgba(255,255,255,0.22);
        border-radius: 12px; padding: 8px 12px; color: rgba(255,255,255,0.85); font-size: 12px;
        margin-bottom: 10px; outline: none; cursor: pointer;
      }
      .param-row { display: flex; align-items: center; gap: 10px; background: rgba(255,255,255,0.05); padding: 10px 12px; border-radius: 12px; margin-bottom: 12px; }
      .param-row input[type="range"] { flex: 1; accent-color: ${this._config.accent_color}; }
      .param-val { font-size: 14px; font-weight: 600; min-width: 52px; text-align: right; }
      .ed-footer { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: auto; padding-top: 10px; }
      .btn-cancel, .btn-save { border: none; border-radius: 18px; padding: 11px; font-size: 14px; font-weight: 600; cursor: pointer; }
      .btn-cancel { background: rgba(255,255,255,0.1); color: #fff; }
      .plan-slot-list { display: flex; flex-direction: column; gap: 10px; margin-bottom: 14px; }
      .plan-slot-card {
        background: rgba(255,255,255,0.05); border-radius: 16px; padding: 12px 14px;
        border: 1px solid rgba(255,255,255,0.07); display: flex; flex-direction: column; gap: 10px;
      }
      .plan-slot-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .plan-time-group { display: flex; align-items: center; gap: 8px; flex: 1; font-size: 18px; font-weight: 600; }
      .plan-time-btn {
        flex: 1; max-width: 120px; height: 42px;
        background: rgba(0,0,0,0.38); border: 1px solid rgba(255,255,255,0.16); border-radius: 12px;
        color: #fff; font-size: 19px; font-weight: 600; letter-spacing: 0.5px;
        cursor: pointer; transition: all 0.15s ease;
      }
      .plan-time-btn.active {
        background: ${this._config.accent_color}; border-color: ${this._config.accent_color};
        box-shadow: 0 4px 12px rgba(10,132,255,0.35);
      }
      .plan-del-slot {
        background: rgba(255,69,58,0.18); color: #FF453A; border: none; width: 28px; height: 28px;
        border-radius: 50%; font-size: 15px; cursor: pointer; display: flex; align-items: center; justify-content: center;
      }
      .plan-add-slot {
        width: 100%; padding: 10px; border-radius: 12px; border: 1px dashed rgba(255,255,255,0.22);
        background: rgba(255,255,255,0.03); color: #fff; font-size: 13px; font-weight: 500; cursor: pointer; margin-bottom: 14px;
      }
      .plan-add-slot:hover { background: rgba(255,255,255,0.08); }
      .btn-save { background: ${this._config.accent_color}; color: #fff; box-shadow: 0 4px 14px rgba(10,132,255,0.4); }
    `;
  }

  _render() {
    if (!this.shadowRoot) return;
    const dayLetters = ['M', 'D', 'M', 'D', 'F', 'S', 'S'];

    this.shadowRoot.innerHTML = '';
    const styleEl = document.createElement('style');
    styleEl.textContent = this._getStyles();
    this.shadowRoot.appendChild(styleEl);

    const card = document.createElement('div');
    card.className = 'card';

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
      mLabel.title = 'Alle Schaltuhren dieser Karte umschalten';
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


    // 1. Intelligente Sortierung: Aktive Uhren oben (nach nächstem Trigger), deaktivierte darunter
    const sortedSchedules = [...allSchedules].sort((a, b) => {
      if (a.state !== b.state) return a.state === 'on' ? -1 : 1;
      const tA = a.attributes?.next_trigger ? new Date(a.attributes.next_trigger).getTime() : Number.MAX_SAFE_INTEGER;
      const tB = b.attributes?.next_trigger ? new Date(b.attributes.next_trigger).getTime() : Number.MAX_SAFE_INTEGER;
      if (tA !== tB) return tA - tB;
      return (a.attributes?.friendly_name || '').localeCompare(b.attributes?.friendly_name || '');
    });

    // 2. Verfügbare Kategorien automatisch aus den vorhandenen Uhren ermitteln
    const domainLabels = {
      cover: 'Rollos',
      climate: 'Heizung',
      light: 'Licht',
      switch: 'Steckdosen',
      fan: 'Lüftung',
      media_player: 'Medien',
      scene: 'Szenen',
      script: 'Skripte',
      number: 'Sollwerte',
      input_number: 'Sollwerte',
      select: 'Modi',
      input_select: 'Modi'
    };

    const presentCategories = new Map();
    sortedSchedules.forEach(s => {
      const p = this._parseSchedule(s);
      const dom = (p.targetEntity || '').split('.')[0];
      const lbl = domainLabels[dom];
      if (lbl) presentCategories.set(lbl, dom);
    });

    // Filter-Leiste anzeigen, sobald mindestens 2 Uhren existieren
    if (sortedSchedules.length >= 2) {
      const filterBar = document.createElement('div');
      filterBar.className = 'filter-bar';

      const filters = [
        { id: 'all', label: `Alle (${sortedSchedules.length})` },
        { id: 'active', label: `Aktiv (${sortedSchedules.filter(s => s.state === 'on').length})` }
      ];
      presentCategories.forEach((_, lbl) => {
        filters.push({ id: `cat:${lbl}`, label: lbl });
      });

      filters.forEach(f => {
        const pill = document.createElement('button');
        pill.className = `filter-pill ${this._activeFilter === f.id ? 'active' : ''}`;
        pill.textContent = f.label;
        pill.addEventListener('click', () => {
          this._activeFilter = f.id;
          this._renderedHash = '';
          this._render();
        });
        filterBar.appendChild(pill);
      });

      card.appendChild(filterBar);
    }

    // 3. Uhren nach gewähltem Filter eingrenzen
    const schedules = sortedSchedules.filter(s => {
      if (this._activeFilter === 'active') return s.state === 'on';
      if (this._activeFilter.startsWith('cat:')) {
        const wantedLabel = this._activeFilter.slice(4);
        const p = this._parseSchedule(s);
        const dom = (p.targetEntity || '').split('.')[0];
        return domainLabels[dom] === wantedLabel;
      }
      return true;
    });

    const list = document.createElement('div');
    list.className = 'list';

    if (schedules.length === 0) {
      const empty = document.createElement('div');
      empty.style.cssText = 'opacity:0.5; text-align:center; padding:40px 10px;';
      empty.textContent = 'Keine Schaltuhren gefunden. Klicke oben rechts auf +';
      list.appendChild(empty);
    } else {

      schedules.forEach(st => {
        const p = this._parseSchedule(st);
        const item = document.createElement('div');
        item.className = `alarm-item ${p.enabled ? '' : 'disabled'}`;
        item.addEventListener('click', () => this._openEditor(st));

        const left = document.createElement('div');
        left.className = 'alarm-left';

        const nameEl = document.createElement('div');
        nameEl.className = 'alarm-name';
        nameEl.textContent = p.name;

        const timeEl = document.createElement('div');
        timeEl.className = 'alarm-time';
        if (p.timeMode === 'plan' && p.planSlots.length > 0) {
          const firstStart = p.planSlots[0].start;
          const lastStop = p.planSlots[p.planSlots.length - 1].stop;
          timeEl.textContent = `📅 ${firstStart} – ${lastStop}`;
          timeEl.style.fontSize = '24px';
        } else if (p.timeMode === 'sunrise' || p.timeMode === 'sunset') {
          const iconSpan = document.createElement('span');
          iconSpan.textContent = p.timeMode === 'sunrise' ? '🌅' : '🌇';
          const badgeSpan = document.createElement('span');
          badgeSpan.className = 'sun-badge';
          badgeSpan.textContent = p.sunOffset === 0 ? '0 min' : `${p.sunOffset > 0 ? '+' : ''}${p.sunOffset} min`;
          timeEl.append(iconSpan, badgeSpan);
        } else {
          timeEl.textContent = `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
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
        daysEl.className = 'alarm-days';
        dayLetters.forEach((l, idx) => {
          const dSpan = document.createElement('span');
          dSpan.className = `day-char ${p.activeDays[idx] ? 'active' : ''}`;
          dSpan.textContent = l;
          daysEl.appendChild(dSpan);
        });

        const subEl = document.createElement('div');
        subEl.className = 'alarm-sub';
        subEl.textContent = this._formatActionBadge(p);

        const nextEl = document.createElement('div');
        nextEl.className = 'alarm-sub';
        nextEl.style.color = 'rgba(255, 255, 255, 0.78)';
        nextEl.style.marginTop = '4px';
        nextEl.textContent = this._formatNextTrigger(p);

        left.append(nameEl, timeEl, daysEl, subEl, nextEl);

        const swLabel = document.createElement('label');
        swLabel.className = 'switch';
        swLabel.addEventListener('click', e => e.stopPropagation());
        const swInput = document.createElement('input');
        swInput.type = 'checkbox';
        swInput.checked = p.enabled;
        swInput.addEventListener('change', () => {
          const service = swInput.checked ? 'turn_on' : 'turn_off';
          this._hass.callService('switch', service, { entity_id: p.entity_id });
        });
        const swSlider = document.createElement('span');
        swSlider.className = 'slider';
        swLabel.append(swInput, swSlider);

        item.append(left, swLabel);
        list.appendChild(item);
      });
    }

    card.appendChild(list);
    this.shadowRoot.appendChild(card);

    if (this._draft) {
      const freshOverlay = this._buildEditorElement();
      if (this._modalOverlay && document.body.contains(this._modalOverlay)) {
        // Pop-up-Rahmen bleibt stehen: nur die inneren Kind-Elemente austauschen (kein Durchklicken!)
        const oldModal = this._modalOverlay.querySelector('.editor-modal');
        const newModal = freshOverlay.querySelector('.editor-modal');
        if (oldModal && newModal) {
          const prevScroll = oldModal.scrollTop;
          oldModal.replaceChildren(...newModal.childNodes);
          oldModal.scrollTop = prevScroll;
        }
      } else {
        // Erstes Öffnen: eigenes Pop-up für diese Karte erstellen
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
    const actions = this._getActionsForEntity(d.targetEntity);
    const currentAction = actions.find(a => a.id === d.actionId) || actions[0];
    const dayLetters = ['M', 'D', 'M', 'D', 'F', 'S', 'S'];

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
    overlay.appendChild(modal);


    const top = document.createElement('div');
    top.className = 'ed-top';
    const edTitle = document.createElement('div');
    edTitle.className = 'ed-title';
    edTitle.textContent = d.isNew ? 'Neue Schaltuhr' : 'Schaltuhr bearbeiten';
    top.appendChild(edTitle);

    const topActions = document.createElement('div');
    topActions.className = 'ed-top-actions';

    // 1. "Jetzt testen"-Button (funktioniert bei neuen & bestehenden Uhren)
    const testBtn = document.createElement('button');
    testBtn.type = 'button';
    testBtn.className = 'act-pill-btn';
    testBtn.textContent = '▶ Testen';
    testBtn.title = 'Aktion jetzt sofort ausführen';
    testBtn.addEventListener('click', async () => {
      if (!this._hass || !d.targetEntity) return;
      const slotRef = d.timeMode === 'plan' ? (d.planSlots[0] || {}) : d;
      const actId = slotRef.actionId;
      const pVal = slotRef.paramValue;
      const actObj = actions.find(a => a.id === actId) || actions[0];
      if (!actObj) return;
      const fullSrv = actObj.service || actObj.id || 'homeassistant.turn_on';
      const [srvDomain, srvName] = fullSrv.split('.');
      const testEntities = (Array.isArray(d.targetEntities) && d.targetEntities.length > 0) ? d.targetEntities : [d.targetEntity];
      const srvData = { entity_id: testEntities, ...(actObj.fixedData || {}) };
      if (actObj.param && pVal !== null && pVal !== '') {
        srvData[actObj.param] = Number(pVal);
      }
      try {
        await this._hass.callService(srvDomain, srvName, srvData);
        testBtn.textContent = '✓ Ausgeführt';
        testBtn.classList.add('success');
        setTimeout(() => {
          testBtn.textContent = '▶ Testen';
          testBtn.classList.remove('success');
        }, 1600);
      } catch (err) {
        alert(`Test fehlgeschlagen:\n${err?.message || JSON.stringify(err)}`);
      }
    });
    topActions.appendChild(testBtn);

    if (!d.isNew) {
      // 2. "Duplizieren"-Button
      const dupBtn = document.createElement('button');
      dupBtn.type = 'button';
      dupBtn.className = 'act-pill-btn';
      dupBtn.textContent = 'Kopieren';
      dupBtn.title = 'Schaltuhr als Kopie übernehmen';
      dupBtn.addEventListener('click', () => {
        this._draft.isNew = true;
        this._draft.entity_id = null;
        this._draft.name = `${this._draft.name} (Kopie)`.trim();
        this._render();
      });
      topActions.appendChild(dupBtn);

      // 3. "Löschen"-Button
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'del-btn';
      delBtn.textContent = 'Löschen';
      delBtn.addEventListener('click', () => this._deleteDraft());
      topActions.appendChild(delBtn);
    }
    top.appendChild(topActions);
    modal.appendChild(top);


    const inpName = document.createElement('input');
    inpName.type = 'text';
    inpName.className = 'ed-input';
    inpName.placeholder = 'Name der Schaltuhr';
    inpName.value = d.name;
    inpName.addEventListener('input', e => { this._draft.name = e.target.value; });
    modal.appendChild(inpName);

    const modeTabs = document.createElement('div');
    modeTabs.className = 'mode-tabs';
    [['fixed', 'Uhrzeit'], ['sunrise', 'Aufgang'], ['sunset', 'Untergang'], ['plan', 'Zeitplan']].forEach(([m, lbl]) => {
      const btn = document.createElement('button');
      btn.className = `mode-tab ${d.timeMode === m ? 'active' : ''}`;
      btn.textContent = lbl;
      btn.addEventListener('click', () => { this._draft.timeMode = m; this._render(); });
      modeTabs.appendChild(btn);
    });
    modal.appendChild(modeTabs);

    const buildTargetSelect = () => {
      const wrap = document.createElement('div');
      const currentList = (Array.isArray(d.targetEntities) && d.targetEntities.length > 0)
        ? d.targetEntities
        : (d.targetEntity ? [d.targetEntity] : []);

      const selEntity = document.createElement('select');
      selEntity.className = 'ed-select';
      targets.forEach(t => {
        const opt = document.createElement('option');
        opt.value = t.entity_id;
        opt.textContent = t.attributes.friendly_name || t.entity_id;
        if (t.entity_id === d.targetEntity) opt.selected = true;
        selEntity.appendChild(opt);
      });
      selEntity.addEventListener('change', e => {
        const newPrimary = e.target.value;
        const newDom = newPrimary.split('.')[0];
        this._draft.targetEntity = newPrimary;
        // Nur kompatible Geräte derselben Domain behalten, neues Hauptgerät an Position 1
        const keptOthers = currentList.filter(id => id !== newPrimary && id.split('.')[0] === newDom);
        this._draft.targetEntities = [newPrimary, ...keptOthers];

        const acts = this._getActionsForEntity(newPrimary);
        this._draft.actionId = acts[0]?.id || '';
        this._draft.paramValue = acts[0]?.default ?? null;
        this._draft.planSlots.forEach(sl => {
          sl.actionId = acts[0]?.id || '';
          sl.paramValue = acts[0]?.default ?? null;
        });
        this._render();
      });
      wrap.appendChild(selEntity);

      // Zusätzliche Geräte als entfernbare Chips anzeigen
      const extraIds = currentList.slice(1);
      if (extraIds.length > 0) {
        const chipsWrap = document.createElement('div');
        chipsWrap.className = 'extra-targets-wrap';
        extraIds.forEach(extId => {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'target-chip';
          const friendly = this._hass?.states[extId]?.attributes?.friendly_name || extId;
          chip.textContent = `${friendly} ✕`;
          chip.title = 'Gerät aus dieser Schaltuhr entfernen';
          chip.addEventListener('click', () => {
            this._draft.targetEntities = currentList.filter(id => id !== extId);
            this._render();
          });
          chipsWrap.appendChild(chip);
        });
        wrap.appendChild(chipsWrap);
      }

      // Dropdown zum Hinzufügen weiterer kompatibler Geräte derselben Domain
      const primaryDom = (d.targetEntity || '').split('.')[0];
      const sameDomainCandidates = targets.filter(
        t => t.entity_id.split('.')[0] === primaryDom && !currentList.includes(t.entity_id)
      );

      if (sameDomainCandidates.length > 0) {
        const addSel = document.createElement('select');
        addSel.className = 'add-target-select';
        const placeholderOpt = document.createElement('option');
        placeholderOpt.value = '';
        placeholderOpt.textContent = '+ Weiteres Gerät hinzufügen (Gruppen-Aktion)...';
        addSel.appendChild(placeholderOpt);

        sameDomainCandidates.forEach(c => {
          const opt = document.createElement('option');
          opt.value = c.entity_id;
          opt.textContent = c.attributes.friendly_name || c.entity_id;
          addSel.appendChild(opt);
        });

        addSel.addEventListener('change', e => {
          if (!e.target.value) return;
          this._draft.targetEntities = [...currentList, e.target.value];
          this._render();
        });
        wrap.appendChild(addSel);
      }

      return wrap;
    };


    const createScrollWheel = (curHour, curMin, onHourChange, onMinChange) => {
      const wheelBox = document.createElement('div');
      wheelBox.className = 'wheel-box';
      const hl = document.createElement('div');
      hl.className = 'wheel-highlight';
      wheelBox.appendChild(hl);

      const makeWheel = (max, currentVal, onSelect) => {
        const col = document.createElement('div');
        col.className = 'wheel-col';
        const padTop = document.createElement('div');
        padTop.className = 'wheel-pad';
        col.appendChild(padTop);

        for (let i = 0; i < max; i++) {
          const it = document.createElement('div');
          it.className = `wheel-item ${currentVal === i ? 'selected' : ''}`;
          it.textContent = String(i).padStart(2, '0');
          it.addEventListener('click', () => {
            onSelect(i);
            col.scrollTo({ top: i * 40, behavior: 'smooth' });
          });
          col.appendChild(it);
        }

        const padBot = document.createElement('div');
        padBot.className = 'wheel-pad';
        col.appendChild(padBot);

        setTimeout(() => { col.scrollTop = currentVal * 40; }, 0);
        col.addEventListener('scroll', () => {
          const idx = Math.round(col.scrollTop / 40);
          if (idx >= 0 && idx < max) {
            onSelect(idx);
            col.querySelectorAll('.wheel-item').forEach((el, k) => el.classList.toggle('selected', k === idx));
          }
        });
        return col;
      };

      const wHour = makeWheel(24, curHour, onHourChange);
      const sep = document.createElement('div');
      sep.className = 'wheel-sep';
      sep.textContent = ':';
      const wMin = makeWheel(60, curMin, onMinChange);

      wheelBox.append(wHour, sep, wMin);
      return wheelBox;
    };

    if (d.timeMode === 'plan') {
      const lblDevPlan = document.createElement('div');
      lblDevPlan.className = 'sec-label';
      lblDevPlan.textContent = 'Gerät für Zeitplan';
      modal.appendChild(lblDevPlan);
      modal.appendChild(buildTargetSelect());

      const lblSlots = document.createElement('div');
      lblSlots.className = 'sec-label';
      lblSlots.textContent = 'Zeitabschnitte (antippen zum Einstellen)';
      modal.appendChild(lblSlots);

      const slotList = document.createElement('div');
      slotList.className = 'plan-slot-list';

      d.planSlots.forEach((sl, idx) => {
        const card = document.createElement('div');
        card.className = 'plan-slot-card';
        const sType = sl.slotType || 'fixed';

        const modeBar = document.createElement('div');
        modeBar.style.cssText = 'display:flex; align-items:center; justify-content:space-between; gap:8px;';

        const typePills = document.createElement('div');
        typePills.style.cssText = 'display:flex; gap:4px; background:rgba(0,0,0,0.22); padding:3px; border-radius:10px;';
        [['fixed', 'Uhrzeit'], ['sunrise', '🌅 Aufgang'], ['sunset', '🌇 Untergang']].forEach(([val, lbl]) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.textContent = lbl;
          const active = sType === val;
          b.style.cssText = `padding:5px 9px; border-radius:8px; border:none; font-size:11px; font-weight:600; cursor:pointer; transition:all 0.15s; background:${active ? this._config.accent_color : 'transparent'}; color:${active ? '#fff' : 'rgba(255,255,255,0.65)'};`;
          b.addEventListener('click', () => {
            sl.slotType = val;
            if (val === 'sunset' && !sl.limitEnabled) {
              sl.limitType = 'latest';
              sl.limitTime = '21:30';
            } else if (val === 'sunrise' && !sl.limitEnabled) {
              sl.limitType = 'earliest';
              sl.limitTime = '07:00';
            }
            this._draft.editingSlot = null;
            this._render();
          });
          typePills.appendChild(b);
        });
        modeBar.appendChild(typePills);

        if (d.planSlots.length > 1) {
          const btnDel = document.createElement('button');
          btnDel.className = 'plan-del-slot';
          btnDel.textContent = '✕';
          btnDel.addEventListener('click', () => {
            this._draft.editingSlot = null;
            this._draft.planSlots.splice(idx, 1);
            this._render();
          });
          modeBar.appendChild(btnDel);
        }
        card.appendChild(modeBar);

        if (sType === 'fixed') {
          const timeGrp = document.createElement('div');
          timeGrp.className = 'plan-time-group';

          const isEditingStart = d.editingSlot?.idx === idx && d.editingSlot?.field === 'start';
          const isEditingStop = d.editingSlot?.idx === idx && d.editingSlot?.field === 'stop';

          const btnStart = document.createElement('button');
          btnStart.className = `plan-time-btn ${isEditingStart ? 'active' : ''}`;
          btnStart.textContent = sl.start;
          btnStart.addEventListener('click', () => {
            this._draft.editingSlot = isEditingStart ? null : { idx, field: 'start' };
            this._render();
          });

          timeGrp.appendChild(btnStart);

          let btnStop = null;
          if (!d.planNoStop) {
            const dash = document.createElement('span');
            dash.textContent = '–';

            btnStop = document.createElement('button');
            btnStop.className = `plan-time-btn ${isEditingStop ? 'active' : ''}`;
            btnStop.textContent = sl.stop;
            btnStop.addEventListener('click', () => {
              this._draft.editingSlot = isEditingStop ? null : { idx, field: 'stop' };
              this._render();
            });

            timeGrp.append(dash, btnStop);
          }

          card.appendChild(timeGrp);

          if (isEditingStart || (isEditingStop && btnStop)) {
            const fieldKey = isEditingStart ? 'start' : 'stop';
            const targetBtn = isEditingStart ? btnStart : btnStop;
            const parts = (sl[fieldKey] || '07:00').split(':');
            let curH = parseInt(parts[0], 10) || 0;
            let curM = parseInt(parts[1], 10) || 0;

            const updateTimeStr = () => {
              sl[fieldKey] = `${String(curH).padStart(2, '0')}:${String(curM).padStart(2, '0')}`;
              targetBtn.textContent = sl[fieldKey];
            };

            const slotWheel = createScrollWheel(
              curH,
              curM,
              val => { curH = val; updateTimeStr(); },
              val => { curM = val; updateTimeStr(); }
            );
            slotWheel.style.marginBottom = '2px';
            card.appendChild(slotWheel);
          }
        } else {
          const sunRow = document.createElement('div');
          sunRow.style.cssText = 'display:flex; align-items:center; justify-content:space-between; gap:8px; padding:4px 0;';

          const offControls = document.createElement('div');
          offControls.style.cssText = 'display:flex; align-items:center; gap:8px;';

          const btnMinus = document.createElement('button');
          btnMinus.type = 'button';
          btnMinus.className = 'sun-step-btn';
          btnMinus.textContent = '−';

          const offLbl = document.createElement('span');
          offLbl.style.cssText = 'font-size:15px; font-weight:700; min-width:68px; text-align:center;';
          const updOff = () => {
            const v = sl.sunOffset || 0;
            offLbl.textContent = v === 0 ? '0 min' : `${v > 0 ? '+' : ''}${v} min`;
          };
          updOff();

          const btnPlus = document.createElement('button');
          btnPlus.type = 'button';
          btnPlus.className = 'sun-step-btn';
          btnPlus.textContent = '+';

          btnMinus.addEventListener('click', () => {
            sl.sunOffset = Math.max(-180, (sl.sunOffset || 0) - 5);
            updOff();
          });
          btnPlus.addEventListener('click', () => {
            sl.sunOffset = Math.min(180, (sl.sunOffset || 0) + 5);
            updOff();
          });

          offControls.append(btnMinus, offLbl, btnPlus);

          const quickGrp = document.createElement('div');
          quickGrp.style.cssText = 'display:flex; gap:4px;';
          [-15, 0, 15].forEach(q => {
            const qb = document.createElement('button');
            qb.type = 'button';
            qb.className = 'sun-quick-btn';
            qb.textContent = q === 0 ? '0' : (q > 0 ? `+${q}` : `${q}`);
            qb.addEventListener('click', () => {
              sl.sunOffset = q === 0 ? 0 : Math.max(-180, Math.min(180, (sl.sunOffset || 0) + q));
              updOff();
            });
            quickGrp.appendChild(qb);
          });


          sunRow.append(offControls, quickGrp);
          card.appendChild(sunRow);

          const limRow = document.createElement('div');
          limRow.style.cssText = 'display:flex; align-items:center; justify-content:space-between; gap:8px; background:rgba(0,0,0,0.18); padding:8px 10px; border-radius:10px;';

          const limLeft = document.createElement('div');
          limLeft.style.cssText = 'display:flex; align-items:center; gap:6px; flex:1;';

          const limChk = document.createElement('input');
          limChk.type = 'checkbox';
          limChk.checked = !!sl.limitEnabled;
          limChk.style.cssText = 'width:16px; height:16px; cursor:pointer;';
          limChk.addEventListener('change', e => {
            sl.limitEnabled = e.target.checked;
            this._draft.editingSlot = e.target.checked ? { idx, field: 'limit' } : null;
            this._render();
          });

          const limSel = document.createElement('select');
          limSel.className = 'ed-select';
          limSel.style.cssText = 'margin-bottom:0; padding:4px 8px; font-size:12px; border-radius:8px; width:auto;';
          [['earliest', 'Frühestens um'], ['latest', 'Spätestens um']].forEach(([v, t]) => {
            const o = document.createElement('option');
            o.value = v;
            o.textContent = t;
            limSel.appendChild(o);
          });
          limSel.value = sl.limitType || (sType === 'sunset' ? 'latest' : 'earliest');
          limSel.addEventListener('change', e => {
            sl.limitType = e.target.value;
            if (!sl.limitEnabled) sl.limitEnabled = true;
            this._render();
          });

          limLeft.append(limChk, limSel);

          const isEditingLim = d.editingSlot?.idx === idx && d.editingSlot?.field === 'limit';
          const btnLim = document.createElement('button');
          btnLim.type = 'button';
          btnLim.className = `plan-time-btn ${isEditingLim ? 'active' : ''}`;
          btnLim.style.cssText = `padding:5px 10px; font-size:14px; opacity:${sl.limitEnabled ? '1' : '0.45'};`;
          btnLim.textContent = sl.limitTime || '07:00';
          btnLim.addEventListener('click', () => {
            if (!sl.limitEnabled) sl.limitEnabled = true;
            this._draft.editingSlot = isEditingLim ? null : { idx, field: 'limit' };
            this._render();
          });

          limRow.append(limLeft, btnLim);
          card.appendChild(limRow);

          if (sl.limitEnabled && isEditingLim) {
            const parts = (sl.limitTime || '07:00').split(':');
            let curH = parseInt(parts[0], 10) || 0;
            let curM = parseInt(parts[1], 10) || 0;
            const updLim = () => {
              sl.limitTime = `${String(curH).padStart(2, '0')}:${String(curM).padStart(2, '0')}`;
              btnLim.textContent = sl.limitTime;
            };
            const limWheel = createScrollWheel(
              curH,
              curM,
              v => { curH = v; updLim(); },
              v => { curM = v; updLim(); }
            );
            limWheel.style.marginBottom = '2px';
            card.appendChild(limWheel);
          }
        }
        const slotAct = actions.find(a => a.id === sl.actionId) || actions[0];
        const selSlotAct = document.createElement('select');
        selSlotAct.className = 'ed-select';
        selSlotAct.style.marginBottom = '0';
        actions.forEach(a => {
          const opt = document.createElement('option');
          opt.value = a.id;
          opt.textContent = a.label;
          if (a.id === slotAct?.id) opt.selected = true;
          selSlotAct.appendChild(opt);
        });
        selSlotAct.addEventListener('change', e => {
          sl.actionId = e.target.value;
          const act = actions.find(a => a.id === sl.actionId);
          sl.paramValue = act?.default ?? null;
          this._render();
        });
        card.appendChild(selSlotAct);

        if (slotAct?.param) {
          const pRow = document.createElement('div');
          pRow.className = 'param-row';
          pRow.style.marginBottom = '0';
          const rng = document.createElement('input');
          rng.type = 'range';
          rng.min = slotAct.min;
          rng.max = slotAct.max;
          rng.step = slotAct.step;
          rng.value = sl.paramValue ?? slotAct.default;

          const pVal = document.createElement('div');
          pVal.className = 'param-val';
          pVal.textContent = `${rng.value} ${slotAct.unit}`;

          rng.addEventListener('input', e => {
            sl.paramValue = e.target.value;
            pVal.textContent = `${e.target.value} ${slotAct.unit}`;
          });
          pRow.append(rng, pVal);
          card.appendChild(pRow);
        }

        slotList.appendChild(card);
      });

      modal.appendChild(slotList);

      const noStopRow = document.createElement('label');
      noStopRow.style.cssText = 'display:flex; align-items:center; justify-content:space-between; gap:10px; background:rgba(255,255,255,0.05); padding:10px 12px; border-radius:12px; margin-bottom:10px; cursor:pointer; font-size:13px; font-weight:500;';
      const noStopTxt = document.createElement('span');
      noStopTxt.textContent = 'Ohne automatisches Ausschalten am Ende';
      const noStopChk = document.createElement('input');
      noStopChk.type = 'checkbox';
      noStopChk.checked = !!d.planNoStop;
      noStopChk.style.cssText = 'width:18px; height:18px; cursor:pointer;';
      noStopChk.addEventListener('change', e => {
        this._draft.planNoStop = e.target.checked;
        if (this._draft.planNoStop && this._draft.editingSlot?.field === 'stop') {
          this._draft.editingSlot = null;
        }
        this._render();
      });
      noStopRow.append(noStopTxt, noStopChk);
      modal.appendChild(noStopRow);

      const btnAddSlot = document.createElement('button');
      btnAddSlot.className = 'plan-add-slot';
      btnAddSlot.textContent = '+ Weiteren Zeitabschnitt hinzufügen';
      btnAddSlot.addEventListener('click', () => {
        const last = d.planSlots[d.planSlots.length - 1];
        const nextStart = last ? (d.planNoStop ? last.start : last.stop) : '18:00';
        const firstAct = actions[0] || {};
        this._draft.planSlots.push({
          slotType: 'fixed',
          start: nextStart,
          stop: '22:00',
          sunOffset: 0,
          limitEnabled: false,
          limitType: 'earliest',
          limitTime: '07:00',
          actionId: firstAct.id || '',
          paramValue: firstAct.default ?? null
        });
        this._draft.editingSlot = { idx: this._draft.planSlots.length - 1, field: d.planNoStop ? 'start' : 'stop' };
        this._render();
      });
      modal.appendChild(btnAddSlot);
    } else if (d.timeMode === 'fixed') {
      const wheelBox = document.createElement('div');


      wheelBox.className = 'wheel-box';
      const hl = document.createElement('div');
      hl.className = 'wheel-highlight';
      wheelBox.appendChild(hl);

      const makeWheel = (max, currentVal, onSelect) => {
        const col = document.createElement('div');
        col.className = 'wheel-col';
        const padTop = document.createElement('div');
        padTop.className = 'wheel-pad';
        col.appendChild(padTop);

        for (let i = 0; i < max; i++) {
          const it = document.createElement('div');
          it.className = `wheel-item ${currentVal === i ? 'selected' : ''}`;
          it.textContent = String(i).padStart(2, '0');
          it.addEventListener('click', () => {
            onSelect(i);
            col.scrollTo({ top: i * 40, behavior: 'smooth' });
          });
          col.appendChild(it);
        }

        const padBot = document.createElement('div');
        padBot.className = 'wheel-pad';
        col.appendChild(padBot);

        setTimeout(() => { col.scrollTop = currentVal * 40; }, 0);
        col.addEventListener('scroll', () => {
          const idx = Math.round(col.scrollTop / 40);
          if (idx >= 0 && idx < max) {
            onSelect(idx);
            col.querySelectorAll('.wheel-item').forEach((el, k) => el.classList.toggle('selected', k === idx));
          }
        });
        return col;
      };

      const wHour = makeWheel(24, d.hour, val => { this._draft.hour = val; });
      const sep = document.createElement('div');
      sep.className = 'wheel-sep';
      sep.textContent = ':';
      const wMin = makeWheel(60, d.minute, val => { this._draft.minute = val; });

      wheelBox.append(wHour, sep, wMin);
      modal.appendChild(wheelBox);
    } else {
      const sunBox = document.createElement('div');
      sunBox.className = 'sun-offset-box';

      const btnMinus = document.createElement('button');
      btnMinus.className = 'offset-btn';
      btnMinus.textContent = '−1';
      btnMinus.addEventListener('click', () => { this._draft.sunOffset = Math.max(-180, this._draft.sunOffset - 1); this._render(); });

      const mid = document.createElement('div');
      const valEl = document.createElement('div');
      valEl.className = 'offset-val';
      valEl.textContent = `${d.sunOffset > 0 ? '+' : ''}${d.sunOffset} Min.`;
      const hintEl = document.createElement('div');
      hintEl.className = 'offset-hint';
      hintEl.textContent = d.sunOffset === 0 ? 'Genau zum Ereignis' : d.sunOffset < 0 ? `${Math.abs(d.sunOffset)} Min. davor` : `${d.sunOffset} Min. danach`;
      mid.append(valEl, hintEl);

      const btnPlus = document.createElement('button');
      btnPlus.className = 'offset-btn';
      btnPlus.textContent = '+1';
      btnPlus.addEventListener('click', () => { this._draft.sunOffset = Math.min(180, this._draft.sunOffset + 1); this._render(); });

      sunBox.append(btnMinus, mid, btnPlus);
      modal.appendChild(sunBox);
    }


    const lblRep = document.createElement('div');
    lblRep.className = 'sec-label';
    lblRep.textContent = 'Wiederholen';
    modal.appendChild(lblRep);

    const presetRow = document.createElement('div');
    presetRow.className = 'preset-row';
    [['once', 'Einmal'], ['workdays', 'Werktage'], ['daily', 'Täglich'], ['weekend', 'Wochenende']].forEach(([pr, lbl]) => {
      const b = document.createElement('button');
      b.className = `preset-btn ${d.repeatPreset === pr ? 'active' : ''}`;
      b.textContent = lbl;
      b.addEventListener('click', () => {
        this._draft.repeatPreset = pr;
        if (pr === 'workdays') this._draft.activeDays = [true, true, true, true, true, false, false];
        else if (pr === 'daily') this._draft.activeDays = [true, true, true, true, true, true, true];
        else if (pr === 'weekend') this._draft.activeDays = [false, false, false, false, false, true, true];
        this._render();
      });
      presetRow.appendChild(b);
    });
    modal.appendChild(presetRow);

    const daysRow = document.createElement('div');
    daysRow.className = 'days-row';
    dayLetters.forEach((l, i) => {
      const b = document.createElement('button');
      b.className = `day-circle ${d.activeDays[i] ? 'active' : ''}`;
      b.textContent = l;
      b.addEventListener('click', () => {
        this._draft.activeDays[i] = !this._draft.activeDays[i];
        this._draft.repeatPreset = 'custom';
        this._render();
      });
      daysRow.appendChild(b);
    });
    modal.appendChild(daysRow);

    if (d.timeMode !== 'plan') {
      const lblDev = document.createElement('div');
      lblDev.className = 'sec-label';
      lblDev.textContent = 'Gerät & Aktion';
      modal.appendChild(lblDev);

      modal.appendChild(buildTargetSelect());

      const selAction = document.createElement('select');
      selAction.className = 'ed-select';
      actions.forEach(a => {
        const opt = document.createElement('option');
        opt.value = a.id;
        opt.textContent = a.label;
        if (a.id === currentAction?.id) opt.selected = true;
        selAction.appendChild(opt);
      });
      selAction.addEventListener('change', e => {
        this._draft.actionId = e.target.value;
        const acts = this._getActionsForEntity(this._draft.targetEntity);
        const act = acts.find(a => a.id === this._draft.actionId);
        this._draft.paramValue = act?.default ?? null;
        this._render();
      });
      modal.appendChild(selAction);

      if (currentAction?.param) {
        const pRow = document.createElement('div');
        pRow.className = 'param-row';
        const rng = document.createElement('input');
        rng.type = 'range';
        rng.min = currentAction.min;
        rng.max = currentAction.max;
        rng.step = currentAction.step;
        rng.value = d.paramValue ?? currentAction.default;

        const pVal = document.createElement('div');
        pVal.className = 'param-val';
        pVal.textContent = `${rng.value} ${currentAction.unit}`;

        rng.addEventListener('input', e => {
          this._draft.paramValue = e.target.value;
          pVal.textContent = `${e.target.value} ${currentAction.unit}`;
        });
        pRow.append(rng, pVal);
        modal.appendChild(pRow);
      }
    }


    const footer = document.createElement('div');
    footer.className = 'ed-footer';
    const btnCancel = document.createElement('button');
    btnCancel.className = 'btn-cancel';
    btnCancel.textContent = 'Abbrechen';
    btnCancel.addEventListener('click', () => this._closeEditor());

    const btnSave = document.createElement('button');
    btnSave.className = 'btn-save';
    btnSave.textContent = 'Fertig';
    btnSave.addEventListener('click', () => this._saveDraft());

    footer.append(btnCancel, btnSave);
    modal.appendChild(footer);

    return overlay;
  }

  getCardSize() {
    return 6;
  }
}

customElements.define('glass-scheduler-card', GlassSchedulerCard);

class GlassSchedulerCardEditor extends HTMLElement {
  constructor() {
    super();
    this._searchTerm = '';
  }

  setConfig(config) {
    this._config = {
      title: 'Schaltuhren',
      height: '624px',
      transparent: false,
      accent_color: '#0A84FF',
      include: ['cover', 'light', 'switch', 'climate', 'number', 'input_number', 'scene', 'script', 'fan', 'select', 'input_select', 'media_player'],
      ...config
    };
    this._render();
  }

  set hass(hass) {
    const firstLoad = !this._hass;
    this._hass = hass;
    if (firstLoad && this._config) this._render();
  }

  _fireChanged(newConfig) {
    this._config = newConfig;
    this.dispatchEvent(new CustomEvent('config-changed', {
      detail: { config: newConfig },
      bubbles: true,
      composed: true
    }));
    this._render();
  }

  _getAllSupportedEntities() {
    if (!this._hass) return [];
    const allowedDomains = ['cover', 'climate', 'light', 'switch', 'fan', 'media_player', 'number', 'input_number', 'select', 'input_select', 'scene', 'script'];
    return Object.values(this._hass.states)
      .filter(s => {
        const dom = s.entity_id.split('.')[0];
        if (!allowedDomains.includes(dom)) return false;
        if (s.entity_id.startsWith('switch.schedule_')) return false;
        return true;
      })
      .sort((a, b) => (a.attributes?.friendly_name || a.entity_id).localeCompare(b.attributes?.friendly_name || b.entity_id));
  }

  _render() {
    if (!this._config) return;
    const c = this._config;
    const domains = [
      ['cover', 'Rollos'],
      ['climate', 'Heizung / Klima'],
      ['light', 'Licht'],
      ['switch', 'Steckdosen'],
      ['fan', 'Lüftung'],
      ['media_player', 'Medien'],
      ['number', 'Sollwerte (Number)'],
      ['select', 'Modi (Select)'],
      ['scene', 'Szenen'],
      ['script', 'Skripte']
    ];

    const currentInc = Array.isArray(c.include) ? c.include : [];
    const selectedEntities = currentInc.filter(item => item.includes('.'));
    const allEntities = this._getAllSupportedEntities();

    const q = (this._searchTerm || '').toLowerCase().trim();
    const filteredEntities = allEntities.filter(e => {
      if (selectedEntities.includes(e.entity_id)) return false;
      if (!q) return true;
      const name = (e.attributes?.friendly_name || '').toLowerCase();
      return name.includes(q) || e.entity_id.toLowerCase().includes(q);
    }).slice(0, 25);

    const activeElementId = this.querySelector(':focus')?.id;
    const cursorPos = this.querySelector('#gse-search')?.selectionStart ?? this._searchTerm.length;

    this.innerHTML = `
      <style>
        .gse-wrap { display: flex; flex-direction: column; gap: 14px; padding: 8px 0; font-family: inherit; }
        .gse-row { display: flex; flex-direction: column; gap: 6px; }
        .gse-row-inline { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
        .gse-lbl { font-size: 13px; font-weight: 600; opacity: 0.85; }
        .gse-sub { font-size: 11px; opacity: 0.6; margin-top: -2px; }
        .gse-inp {
          width: 100%; box-sizing: border-box; padding: 10px 12px; border-radius: 10px;
          border: 1px solid var(--divider-color, rgba(255,255,255,0.18));
          background: var(--card-background-color, rgba(0,0,0,0.2)); color: var(--primary-text-color); font-size: 14px;
        }
        .gse-color { width: 48px; height: 36px; border: none; border-radius: 8px; cursor: pointer; background: transparent; }
        .gse-chips { display: flex; flex-wrap: wrap; gap: 8px; }
        .gse-chip {
          padding: 7px 12px; border-radius: 999px; font-size: 12px; font-weight: 600; cursor: pointer;
          border: 1px solid var(--divider-color, rgba(255,255,255,0.2));
          background: transparent; color: var(--primary-text-color); opacity: 0.65; transition: all 0.15s ease;
        }
        .gse-chip.active {
          background: ${c.accent_color || '#0A84FF'}; border-color: ${c.accent_color || '#0A84FF'};
          color: #fff; opacity: 1;
        }
        .gse-ent-box {
          max-height: 190px; overflow-y: auto; display: flex; flex-direction: column; gap: 4px;
          padding: 6px; border-radius: 12px; border: 1px solid var(--divider-color, rgba(255,255,255,0.14));
          background: rgba(0,0,0,0.16);
        }
        .gse-ent-item {
          display: flex; align-items: center; justify-content: space-between; gap: 8px;
          padding: 8px 10px; border-radius: 8px; border: none; background: rgba(255,255,255,0.04);
          color: var(--primary-text-color); text-align: left; cursor: pointer; font-size: 13px;
        }
        .gse-ent-item:hover { background: rgba(255,255,255,0.1); }
        .gse-ent-id { font-size: 11px; opacity: 0.55; }
      </style>
      <div class="gse-wrap">
        <div class="gse-row">
          <label class="gse-lbl">Kartentitel</label>
          <input class="gse-inp" id="gse-title" type="text" value="${c.title || ''}" placeholder="z. B. Schaltuhren">
        </div>
        <div class="gse-row">
          <label class="gse-lbl">Tag / Profil (optional)</label>
          <div class="gse-sub">Leer lassen für normale Schaltuhren, oder z. B. „ferien“ eintragen.</div>
          <input class="gse-inp" id="gse-tag" type="text" value="${c.tag || ''}" placeholder="z. B. ferien">
        </div>
        <div class="gse-row-inline">
          <label class="gse-lbl">Akzentfarbe</label>
          <input class="gse-color" id="gse-color" type="color" value="${c.accent_color || '#0A84FF'}">
        </div>
        <div class="gse-row-inline">
          <label class="gse-lbl">Kartenhöhe (z. B. 624px oder auto)</label>
          <input class="gse-inp" id="gse-height" style="max-width:140px; text-align:right;" type="text" value="${c.height || '624px'}">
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
          <label class="gse-lbl">Ganze Geräte-Bereiche (optional)</label>
          <div class="gse-sub">Tipp: Deaktiviere alle Bereiche, wenn diese Karte nur bestimmte Einzelgeräte zeigen soll.</div>
          <div class="gse-chips">
            ${domains.map(([dom, lbl]) => `
              <button type="button" class="gse-chip ${currentInc.includes(dom) ? 'active' : ''}" data-dom="${dom}">${lbl}</button>
            `).join('')}
          </div>
        </div>

        <div class="gse-row">
          <label class="gse-lbl">Einzelne Geräte für diese Karte auswählen</label>
          ${selectedEntities.length > 0 ? `
            <div class="gse-chips" style="margin-bottom:4px;">
              ${selectedEntities.map(entId => {
                const friendly = this._hass?.states[entId]?.attributes?.friendly_name || entId;
                return `<button type="button" class="gse-chip active" data-rem-ent="${entId}">${friendly} ✕</button>`;
              }).join('')}
            </div>
          ` : ''}
          <input class="gse-inp" id="gse-search" type="text" value="${this._searchTerm}" placeholder="Gerät suchen (z. B. Klima, Küche, Rollo)...">
          <div class="gse-ent-box" id="gse-ent-box"></div>
        </div>
      </div>
    `;

    if (activeElementId === 'gse-search') {
      const inp = this.querySelector('#gse-search');
      if (inp) {
        inp.focus();
        inp.setSelectionRange(cursorPos, cursorPos);
      }
    }

    this.querySelector('#gse-title')?.addEventListener('change', e => {
      this._fireChanged({ ...this._config, title: e.target.value });
    });
    this.querySelector('#gse-tag')?.addEventListener('change', e => {
      this._fireChanged({ ...this._config, tag: e.target.value.trim().toLowerCase() });
    });

    this.querySelector('#gse-color')?.addEventListener('change', e => {
      this._fireChanged({ ...this._config, accent_color: e.target.value });
    });
    this.querySelector('#gse-height')?.addEventListener('change', e => {
      this._fireChanged({ ...this._config, height: e.target.value || '624px' });
    });
    this.querySelector('#gse-transp')?.addEventListener('change', e => {
      this._fireChanged({ ...this._config, transparent: e.target.checked });
    });
    this.querySelector('#gse-header-toggle')?.addEventListener('change', e => {
      this._fireChanged({ ...this._config, show_header_toggle: e.target.checked });
    });


    this.querySelectorAll('.gse-chip[data-dom]').forEach(btn => {
      btn.addEventListener('click', () => {
        const dom = btn.dataset.dom;
        const nextInc = currentInc.includes(dom)
          ? currentInc.filter(x => x !== dom)
          : [...currentInc, dom];
        this._fireChanged({ ...this._config, include: nextInc });
      });
    });

    this.querySelector('#gse-search')?.addEventListener('input', e => {
      this._searchTerm = e.target.value;
      this._render();
    });

    const entBox = this.querySelector('#gse-ent-box');
    if (entBox) {
      if (filteredEntities.length === 0) {
        const empty = document.createElement('div');
        empty.style.cssText = 'opacity:0.5; font-size:12px; padding:8px; text-align:center;';
        empty.textContent = 'Keine weiteren Geräte gefunden';
        entBox.appendChild(empty);
      } else {
        filteredEntities.forEach(e => {
          const itemBtn = document.createElement('button');
          itemBtn.type = 'button';
          itemBtn.className = 'gse-ent-item';

          const nameSpan = document.createElement('span');
          nameSpan.textContent = e.attributes?.friendly_name || e.entity_id;

          const idSpan = document.createElement('span');
          idSpan.className = 'gse-ent-id';
          idSpan.textContent = e.entity_id;

          itemBtn.append(nameSpan, idSpan);
          itemBtn.addEventListener('click', () => {
            const nextInc = currentInc.includes(e.entity_id) ? currentInc : [...currentInc, e.entity_id];
            this._fireChanged({ ...this._config, include: nextInc });
          });
          entBox.appendChild(itemBtn);
        });
      }
    }

    this.querySelectorAll('[data-rem-ent]').forEach(btn => {
      btn.addEventListener('click', () => {
        const entId = btn.dataset.remEnt;
        const nextInc = currentInc.filter(x => x !== entId);
        this._fireChanged({ ...this._config, include: nextInc });
      });
    });
  }
}

if (!customElements.get('glass-scheduler-card-editor')) {
  customElements.define('glass-scheduler-card-editor', GlassSchedulerCardEditor);
}

window.customCards = window.customCards || [];
window.customCards.push({
  type: 'glass-scheduler-card',
  name: 'Glass Scheduler Card',
  description: 'Moderne 3D-Glas-Schaltuhr mit Scrollrad und Mehr-Zeiten-Plänen',
  preview: true
});
