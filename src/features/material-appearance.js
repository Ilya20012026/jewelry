// Material icons are local SVG paths. Only known keys and six-digit colours are accepted.
const materialIcons = {
  ingot: ['Слиток', '<path d="M5 8h14l3 10H2L5 8Z M8 8l2-4h5l2 4 M7 14h10"/>'],
  gem: ['Камень', '<path d="m3 9 4-5h10l4 5-9 12L3 9Z M3 9h18 M8 4l4 17 4-17"/>'],
  ring: ['Кольцо', '<circle cx="12" cy="15" r="6"/><path d="m8 6 2-3h4l2 3-4 3-4-3Z"/>'],
  layers: ['Слои', '<path d="m3 8 9-5 9 5-9 5-9-5Z M3 12l9 5 9-5 M3 16l9 5 9-5"/>'],
  flame: ['Воск / нагрев', '<path d="M12 2c1 6 6 8 6 14a6 6 0 0 1-12 0c0-3 2-6 4-8 0 3 2 4 2 4 2-4 1-7 0-10Z"/>'],
  drop: ['Вода', '<path d="M12 2C9 7 5 11 5 15a7 7 0 0 0 14 0c0-4-4-8-7-13Z M8 15c0 2 1 3 3 4"/>'],
  flask: ['Реагент', '<path d="M9 3h6 M10 3v7L4 19c-.5 1 .2 2 2 2h12c1.8 0 2.5-1 2-2l-6-9V3 M7 15h10"/>'],
  beaker: ['Ёмкость', '<path d="M5 3h14 M7 3v16a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2V3 M7 13h10 M12 7h3 M12 10h3"/>'],
  cube: ['Формомасса', '<path d="m12 2 9 5v10l-9 5-9-5V7l9-5Z M3 7l9 5 9-5 M12 12v10"/>'],
  box: ['Упаковка', '<path d="m3 7 9-4 9 4v11l-9 4-9-4V7Z M3 7l9 5 9-5 M12 12v10 M8 5l9 5"/>'],
  bolt: ['Энергия', '<path d="m13 2-9 12h7l-1 8 10-13h-7l1-7Z"/>'],
  tool: ['Инструмент', '<path d="M14 4a6 6 0 0 0-7 8L3 17a2.8 2.8 0 0 0 4 4l5-6a6 6 0 0 0 8-7l-4 4-4-4 4-4Z"/>'],
  brush: ['Щётка', '<path d="m10 14 8-11 3 2-9 11 M10 14c-4-1-5 3-7 6 5 1 9 0 9-4l-2-2Z"/>'],
  shield: ['Защита', '<path d="m12 2 8 3v7c0 5-4 8-8 10-4-2-8-5-8-10V5l8-3Z M8 12l3 3 5-6"/>'],
  wire: ['Проволока', '<path d="M4 17c0-8 16-8 16-2s-12 6-12 0S20 5 20 9 4 13 4 6"/>'],
  disc: ['Диск', '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/>'],
  scale: ['Весы', '<path d="M12 3v17 M7 21h10 M4 8l8-3 8 3 M4 8l-3 7h6L4 8Z M20 8l-3 7h6l-3-7Z"/>'],
  spark: ['Блеск', '<path d="m12 2 2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5L12 2Z"/>'],
  mask: ['Респиратор', '<path d="M3 9c5-5 13-5 18 0l-2 8-7 4-7-4-2-8Z M8 12l4 2 4-2 M9 17h6"/>'],
  boltNut: ['Крепёж', '<path d="m12 2 9 5v10l-9 5-9-5V7l9-5Z"/><circle cx="12" cy="12" r="4"/>'],
  tag: ['Маркировка', '<path d="M3 4h9l9 9-8 8-10-10V4Z"/><circle cx="8" cy="8" r="1.5"/>'],
  generic: ['Материал', '<path d="m12 3 9 9-9 9-9-9 9-9Z"/>']
};
const materialColors = ['#d6a64b','#c0c9d4','#c77c52','#d85f71','#aa75df','#5b8fe8','#36a8b8','#4bb981','#8793a5','#e68a40'];
const materialDefaults = {
  metal: ['ingot','#d6a64b'], wax: ['flame','#e68a40'], formomass: ['cube','#8793a5'],
  water: ['drop','#5b8fe8'], consumable: ['flask','#aa75df'], packaging: ['box','#c77c52'], energy: ['bolt','#d6a64b']
};
function materialAppearance(material = {}) {
  const defaults = Object.hasOwn(materialDefaults, material.type) ? materialDefaults[material.type] : ['generic','#8793a5'];
  return {
    key: Object.hasOwn(materialIcons, material.iconKey) ? material.iconKey : defaults[0],
    color: /^#[0-9a-f]{6}$/i.test(material.iconColor || '') ? material.iconColor : defaults[1]
  };
}
function materialIconMarkup(material) {
  const { key, color } = materialAppearance(material);
  return `<span class="material-icon" style="--material-color:${color}" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${materialIcons[key][1]}</svg></span>`;
}
function materialPickerMarkup(prefix, appearance) {
  return `<div class="material-picker" data-picker="${prefix}">
    <div class="material-picker-preview">${materialIconMarkup({iconKey:appearance.key,iconColor:appearance.color})}<span>Значок материала</span></div>
    <div class="material-icon-options" role="group" aria-label="Выберите иконку">${Object.entries(materialIcons).map(([key,[label]]) =>
      `<button type="button" class="material-icon-option" data-icon="${key}" aria-label="${label}" title="${label}" aria-pressed="${key === appearance.key}">${materialIconMarkup({iconKey:key,iconColor:appearance.color})}</button>`).join('')}</div>
    <div class="material-color-options" role="group" aria-label="Цвет значка">${materialColors.map(color =>
      `<button type="button" class="material-color-swatch" data-color="${color}" style="--swatch:${color}" aria-label="Цвет ${color}" aria-pressed="${color.toLowerCase() === appearance.color.toLowerCase()}"></button>`).join('')}
      <label>Свой цвет <input type="color" value="${appearance.color}" aria-label="Свой цвет значка"></label>
    </div></div>`;
}
let newMaterialAppearance = materialAppearance();
let newMaterialAppearanceTouched = false;
let editingMaterialAppearance = null;
function mountMaterialPicker(container, appearance, onChange) {
  if (!container) return;
  container.innerHTML = materialPickerMarkup('material', appearance);
  const state = {...appearance};
  function refresh() {
    container.querySelector('.material-picker-preview').innerHTML = materialIconMarkup({iconKey:state.key,iconColor:state.color}) + '<span>Значок материала</span>';
    container.querySelectorAll('[data-icon]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.icon === state.key));
      button.querySelector('.material-icon').style.setProperty('--material-color', state.color);
    });
    container.querySelectorAll('[data-color]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.color.toLowerCase() === state.color.toLowerCase())));
    container.querySelector('input[type=color]').value = state.color;
    onChange({...state});
  }
  container.onclick = event => {
    const icon = event.target.closest('[data-icon]');
    const color = event.target.closest('[data-color]');
    if (icon) state.key = icon.dataset.icon;
    else if (color) state.color = color.dataset.color;
    else return;
    refresh();
  };
  container.oninput = event => {
    if (event.target.type === 'color') { state.color = event.target.value; refresh(); }
  };
}
function castingMaterial(type) { return type==='wax'||type==='metal'; }
function updateDensityField(type) {
  const field=document.getElementById('m_density');
  if(!field) return;
  if(field.dataset.type!==type) field.value='';
  field.dataset.type=type;
  field.disabled=!castingMaterial(type);
  field.style.display=field.disabled?'none':'';
}
function initNewMaterialPicker() {
  updateDensityField(document.getElementById('m_type')?.value);
  const container = document.getElementById('material_new_appearance');
  mountMaterialPicker(container, newMaterialAppearance, value => {newMaterialAppearance = value; newMaterialAppearanceTouched = true;});
}
function resetNewMaterialPicker(type = '') {
  newMaterialAppearance = materialAppearance({type});
  newMaterialAppearanceTouched = false;
  mountMaterialPicker(document.getElementById('material_new_appearance'), newMaterialAppearance, value => {newMaterialAppearance = value; newMaterialAppearanceTouched = true;});
}
function changeNewMaterialType(type) {
  const unlimited=document.getElementById('m_infinite');
  if(unlimited) {
    unlimited.checked=type==='energy';
    toggleUnlimitedMaterial();
  }
  const unit=document.getElementById('m_unit');
  if(unit) unit.value=({energy:'кВт·ч',water:'мл',metal:'г',wax:'г',formomass:'г',packaging:'шт.'})[type]||'';
  updateDensityField(type);
  if (!newMaterialAppearanceTouched) resetNewMaterialPicker(type);
}
function editMaterialAppearance(id) {
  const material = matById(id);
  if (!material) return;
  editingMaterialAppearance = {id, ...materialAppearance(material)};
  let dialog = document.getElementById('material_appearance_dialog');
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.id = 'material_appearance_dialog';
    dialog.className = 'material-appearance-dialog';
    dialog.innerHTML = '<h3>Иконка и цвет</h3><p class="hint" id="material_appearance_name"></p><label id="edit_density_label">Плотность для литья, г/см³ (необязательно)<input id="edit_density" type="number" step="any" min="0"></label><div id="material_edit_picker"></div><div class="entity-actions"><button type="button" class="action" id="material_appearance_save">Сохранить</button><button type="button" class="action" id="material_appearance_cancel">Отмена</button></div>';
    document.body.appendChild(dialog);
    dialog.querySelector('#material_appearance_cancel').onclick = () => dialog.close();
    dialog.querySelector('#material_appearance_save').onclick = () => {
      const current = matById(editingMaterialAppearance.id);
      if (current) {
        if(castingMaterial(current.type)) {
          const field=dialog.querySelector('#edit_density');
          if(!field.validity.valid) return field.reportValidity();
          current.density=Number(field.value||0);
        }
        current.iconKey = editingMaterialAppearance.key;
        current.iconColor = editingMaterialAppearance.color;
        current.updatedAt = new Date().toISOString();
        save(); renderMaterials(); showToast('Настройки материала сохранены', 'success');
      }
      dialog.close();
    };
  }
  dialog.querySelector('h3').textContent=castingMaterial(material.type)?'Плотность и оформление':'Иконка и цвет';
  dialog.querySelector('#edit_density_label').style.display=castingMaterial(material.type)?'block':'none';
  dialog.querySelector('#edit_density').value=material.density||'';
  dialog.querySelector('#material_appearance_name').textContent = material.name;
  mountMaterialPicker(dialog.querySelector('#material_edit_picker'), editingMaterialAppearance, value => Object.assign(editingMaterialAppearance, value));
  dialog.showModal();
}
