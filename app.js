/* ===========
   App State
   =========== */
let rawRows = [];
let data = []; // aggregated: {warna_LED, energi, hasil}
let filteredColors = null; // when slicer active (array or null)
let lastCandidates = [];
let selectedSchedule = null;

/* Helpers */
const $ = id => document.getElementById(id);
const pbixPath = "/mnt/data/6 fikssssssss.pbix";
$('pbixLink').href = pbixPath;

/* Theme init */
(function(){
  const saved = localStorage.getItem('led_theme') || 'light';
  if (saved === 'dark') document.documentElement.classList.add('dark');
})();
$('themeBtn').addEventListener('click', ()=> {
  document.documentElement.classList.toggle('dark');
  localStorage.setItem('led_theme', document.documentElement.classList.contains('dark') ? 'dark' : 'light');
});

/* CSV parse */
function parseCSV(text){
  const lines = text.split(/\r?\n/).map(l=>l.trim()).filter(l=>l!=='');

  if (lines.length < 2) return {hdr:[], rows:[]};
  // remove BOM from header if present
  const hdrRaw = lines[0].replace(/^\uFEFF/, '');
  const hdr = hdrRaw.split(',').map(h=>h.trim());
  const rows = lines.slice(1).map(line => {
    const cols = line.split(',').map(c=>c.trim());
    const obj = {};
    hdr.forEach((h,i)=> obj[h]=cols[i] ?? '');
    return obj;
  });
  return {hdr, rows};
}

/* Map & aggregate */
function mapAndAggregate(hdr, rows){
  const lower = hdr.map(h => h.toLowerCase());
  const idxW = lower.indexOf('warna_led') >=0 ? lower.indexOf('warna_led') : lower.indexOf('warna');
  const idxE = lower.indexOf('energi');
  const idxH = lower.indexOf('hasil');
  if (idxW < 0 || idxE < 0 || idxH < 0) { alert('CSV harus punya kolom: warna_LED, energi, hasil'); return false; }
  const colW = hdr[idxW], colE = hdr[idxE], colH = hdr[idxH];
  const mapped = rows.map(r => ({ warna_LED: r[colW], energi: parseFloat(r[colE]) || 0, hasil: parseFloat(r[colH]) || 0 }));
  if ($('agg').checked) {
    const m = {};
    mapped.forEach(r => {
      if (!m[r.warna_LED]) m[r.warna_LED] = {sumE:0,sumH:0,n:0};
      m[r.warna_LED].sumE += r.energi; m[r.warna_LED].sumH += r.hasil; m[r.warna_LED].n++;
    });
    data = Object.entries(m).map(([warna,v]) => ({ warna_LED: warna, energi: v.sumE / v.n, hasil: v.sumH / v.n }));
  } else {
    data = mapped;
  }
  return true;
}

/* =========================
   COLOR UTILITIES (sync)
   ========================= */

/* mapping nama warna → hex tetap */
const NAMED_COLORS = {
  'biru':    '#3B82F6', // blue-500
  'merah':   '#EF4444', // red-500
  'hijau':   '#22C55E', // green-500
  'kuning':  '#EAB308', // yellow-500
  'magenta': '#DB2777',
  'ungu':    '#8B5CF6',
  // putih jangan pure putih biar tetap kelihatan di background
  'putih':   '#E5E7EB'
};

/* create color from string: pakai mapping dulu, baru fallback hash */
function colorForString(s){
  if (!s) return '#888888';
  const key = String(s).trim().toLowerCase();

  // kalau nama warnanya dikenal → pakai warna fix
  if (NAMED_COLORS[key]) return NAMED_COLORS[key];

  // fallback: hash seperti sebelumnya (biar konsisten untuk nama lain)
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  }
  const hex = ('000000' + (h & 0x00FFFFFF).toString(16).toUpperCase()).slice(-6);
  return '#' + hex;
}


/* luminance and contrast helper -> returns '#fff' or '#000' */
function textColorForBg(hex) {
  if (!hex) return '#000';
  hex = hex.replace('#','');
  if (hex.length === 3) hex = hex.split('').map(c=>c+c).join('');
  const r = parseInt(hex.substring(0,2),16)/255;
  const g = parseInt(hex.substring(2,4),16)/255;
  const b = parseInt(hex.substring(4,6),16)/255;
  // linearize
  const rl = r <= 0.03928 ? r/12.92 : Math.pow((r+0.055)/1.055,2.4);
  const gl = g <= 0.03928 ? g/12.92 : Math.pow((g+0.055)/1.055,2.4);
  const bl = b <= 0.03928 ? b/12.92 : Math.pow((b+0.055)/1.055,2.4);
  const lum = 0.2126*rl + 0.7152*gl + 0.0722*bl;
  return lum > 0.45 ? getComputedStyle(document.documentElement).getPropertyValue('--contrast-black').trim() : getComputedStyle(document.documentElement).getPropertyValue('--contrast-white').trim();
}

/* blend hex color with white by t [0..1] */
function blendWithWhite(hex, t){
  hex = hex.replace('#','');
  if (hex.length === 3) hex = hex.split('').map(c=>c+c).join('');
  const r = Math.round(255 - (255 - parseInt(hex.substring(0,2),16)) * t);
  const g = Math.round(255 - (255 - parseInt(hex.substring(2,4),16)) * t);
  const b = Math.round(255 - (255 - parseInt(hex.substring(4,6),16)) * t);
  return `rgb(${r},${g},${b})`;
}

/* ===================
   UI Updates
   =================== */
function updateSummary(){
  $('cntColors').textContent = data.length;
  if (data.length === 0) {
    $('rangeE').textContent = '-';
    $('avgE').textContent = '-';
    $('maxH').textContent='-';
    $('baselineText').textContent='-';
    $('status').textContent='Belum ada data';
    $('buttonSlicer').innerHTML = '';
    renderChart();
    renderTreemap();
    renderMatrix();
    renderRecommendations([]);
    renderProfiles();
    return;
  }
  const energiList = data.map(d=>d.energi);
  const hasilList = data.map(d=>d.hasil);
  const minE = Math.min(...energiList), maxE = Math.max(...energiList);
  const avg = (energiList.reduce((s,v)=>s+v,0)/energiList.length).toFixed(2);
  const maxH = Math.max(...hasilList);
  $('rangeE').textContent = `${minE} — ${maxE}`;
  $('avgE').textContent = avg;
  $('maxH').textContent = maxH;
  // baseline text
  const baselineObj = computeBaseline();
  $('baselineText').textContent = baselineObj ? (baselineObj.warna_LED || baselineObj.label || '—') : '-';
  $('status').textContent = `Data siap (${data.length} warna).`;
  // build button slicer
  const slicer = $('buttonSlicer'); slicer.innerHTML = '';
  data.forEach(d => {
    const btn = document.createElement('button');
    btn.className = 'btn bg-white/5 rounded small';
    btn.textContent = d.warna_LED;
    // set colored border to sync with visuals
    const c = colorForString(d.warna_LED);
    btn.style.border = `2px solid ${c}22`;
    btn.style.boxShadow = `inset 0 0 0 1px ${c}11`;
    btn.addEventListener('click', ()=> toggleSlicer(d.warna_LED));
    slicer.appendChild(btn);
  });
  renderChart();
  renderTreemap();
  renderMatrix();
}

/* Baseline compute */
function computeBaseline(){
  if (data.length===0) return null;
  const mode = $('baseline').value;
  if (mode === 'max_energy'){
    return data.reduce((a,b)=> a.energi >= b.energi ? a : b);
  } else if (mode === 'avg_energy'){
    return {
      energi: data.reduce((s,d)=>s+d.energi,0)/data.length,
      hasil:  data.reduce((s,d)=>s+d.hasil,0)/data.length,
      label: 'Rata-rata'
    };
  } else {
    const pick = $('baselineCustom').value || data[0].warna_LED;
    return data.find(d=>d.warna_LED === pick) || data[0];
  }
}

/* Draw Chart (Chart.js) */
let barChart = null;
function renderChart(){
  const ctx = $('barChart').getContext('2d');
  const ds = filteredColors ? data.filter(d=> filteredColors.includes(d.warna_LED)) : data;
  const labels = ds.map(d=>d.warna_LED);
  const energi = ds.map(d=>d.energi);
  const hasil = ds.map(d=>d.hasil);

  // generate color arrays from labels for consistency
  const labelColors = labels.map(l => colorForString(l));
  // slightly darker for "hasil"
  const hasilColors = labelColors.map(hex => {
    // darken by blending with black a bit
    return blendHexDark(hex, 0.25);
  });

  if (barChart) barChart.destroy();

  // legend color: Chart.js v3+ takes options.plugins.legend.labels.color
  const textColor = getComputedStyle(document.documentElement).getPropertyValue('--text').trim() || '#111';

  barChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        { label:'Energi', data:energi, backgroundColor: labelColors, borderColor: labelColors, borderWidth: 1 },
        { label:'Hasil', data:hasil, backgroundColor: hasilColors, borderColor: hasilColors, borderWidth: 1 }
      ]
    },
    options: {
      responsive:true,
      interaction:{mode:'index',intersect:false},
      plugins: {
        legend: {
          labels: {
            color: textColor
          }
        },
        tooltip: {
          bodyColor: textColor,
          titleColor: textColor,
          backgroundColor: getComputedStyle(document.documentElement).getPropertyValue('--card')
        }
      },
      scales: {
        x: { ticks: { color: textColor }, grid: { color: 'rgba(0,0,0,0.04)' } },
        y: { ticks: { color: textColor }, grid: { color: 'rgba(0,0,0,0.04)' } }
      }
    }
  });
}

/* helper to darken hex (blend with black) */
function blendHexDark(hex, t){
  hex = hex.replace('#','');
  if (hex.length === 3) hex = hex.split('').map(c=>c+c).join('');
  const r = Math.round(parseInt(hex.substring(0,2),16) * (1 - t));
  const g = Math.round(parseInt(hex.substring(2,4),16) * (1 - t));
  const b = Math.round(parseInt(hex.substring(4,6),16) * (1 - t));
  return `rgb(${r},${g},${b})`;
}

/* Treemap (D3) */
function renderTreemap(){
  const wrap = d3.select('#treemap');
  wrap.selectAll('*').remove();
  const ds = filteredColors ? data.filter(d=> filteredColors.includes(d.warna_LED)) : data;
  if (ds.length===0){
    wrap.append('div').style('padding','12px').text('Tidak ada data untuk treemap');
    return;
  }
  const root = d3.hierarchy({ children: ds.map(d => ({ name: d.warna_LED, value: d.energi })) })
    .sum(d => d.value)
    .sort((a,b) => b.value - a.value);

  const width = wrap.node().clientWidth || 400;
  const height = 320;
  const treemap = d3.treemap().size([width, height]).paddingInner(4);
  treemap(root);

  const svg = wrap.append('svg').attr('width', width).attr('height', height);
  const nodes = svg.selectAll('g').data(root.leaves()).enter()
    .append('g')
    .attr('transform', d => `translate(${d.x0},${d.y0})`);
  nodes.append('rect')
    .attr('width', d => Math.max(0, d.x1 - d.x0))
    .attr('height', d => Math.max(0, d.y1 - d.y0))
    .attr('fill', d => colorForString(d.data.name))
    .attr('stroke', '#fff')
    .attr('stroke-width', 1)
    .on('mouseenter', function(e,d){
      d3.select('#treemap').select('#tt').remove();
      const tooltip = wrap.append('div')
        .attr('id','tt')
        .style('position','absolute')
        .style('pointer-events','none')
        .style('background','#000000cc')
        .style('color','#fff')
        .style('padding','6px')
        .style('border-radius','6px');
      tooltip.html(`<b>${d.data.name}</b><br/>Energi: ${d.data.value}`);
    })
    .on('mousemove', function(e){
      const tt = document.getElementById('tt');
      if (tt) {
        const rect = wrap.node().getBoundingClientRect();
        tt.style.left = (e.clientX - rect.left + 12) + 'px';
        tt.style.top = (e.clientY - rect.top + 12) + 'px';
      }
    })
    .on('mouseleave', function(){
      d3.select('#treemap').select('#tt').remove();
    });

  nodes.append('text')
    .attr('x',4).attr('y',14).style('font-size','12px')
    .style('fill', d => textColorForBg(colorForString(d.data.name)))
    .text(d => d.data.name + ' (' + Math.round(d.data.value) + ')');
}

/* Matrix heatmap */
function renderMatrix(){
  const wrap = $('matrixWrap');
  wrap.innerHTML = '';
  const ds = filteredColors ? data.filter(d=> filteredColors.includes(d.warna_LED)) : data;
  if (ds.length===0){
    wrap.innerHTML = '<div class="muted small">Tidak ada data</div>';
    return;
  }
  // We'll make a small matrix: rows=warna, col=metric (energi, hasil)
  const table = document.createElement('table'); table.className='matrix';
  const thead = document.createElement('thead');
  thead.innerHTML = '<tr><th>Warna</th><th>Energi</th><th>Hasil</th></tr>';
  table.appendChild(thead);
  const tbody = document.createElement('tbody');
  // use per-row color (base) and blend with white by normalized value
  const maxE = Math.max(...ds.map(d=>d.energi)), minE = Math.min(...ds.map(d=>d.energi));
  const maxH = Math.max(...ds.map(d=>d.hasil)), minH = Math.min(...ds.map(d=>d.hasil));
  ds.forEach(d => {
    const tr = document.createElement('tr');
    const tdName = document.createElement('td'); tdName.textContent = d.warna_LED;
    const tdE = document.createElement('td'); tdE.textContent = d.energi;
    const tdH = document.createElement('td'); tdH.textContent = d.hasil;
    // row base color
    const base = colorForString(d.warna_LED);
    // normalize and blend
    const tE = (d.energi - minE) / (maxE - minE || 1);
    const tH = (d.hasil - minH) / (maxH - minH || 1);
    tdE.style.background = blendWithWhite(base, 1 - (0.25 + 0.75 * tE)); // stronger value = darker
    tdH.style.background = blendWithWhite(base, 1 - (0.25 + 0.75 * tH));
    // text color for readability
    tdE.style.color = textColorForBg(rgbToHex(tdE.style.background));
    tdH.style.color = textColorForBg(rgbToHex(tdH.style.background));
    tdName.style.background = 'transparent';
    tdName.style.color = getComputedStyle(document.documentElement).getPropertyValue('--text');
    tbody.appendChild(tr);
    tr.appendChild(tdName); tr.appendChild(tdE); tr.appendChild(tdH);
  });
  table.appendChild(tbody);
  wrap.appendChild(table);
}

/* convert "rgb(r,g,b)" to hex string */
function rgbToHex(rgb) {
  if (!rgb) return '#ffffff';
  const m = rgb.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!m) return '#ffffff';
  const r = parseInt(m[1]);
  const g = parseInt(m[2]);
  const b = parseInt(m[3]);
  return "#" + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1).toUpperCase();
}

/* Button slicer toggle */
function toggleSlicer(warna){
  if (!filteredColors) filteredColors = [warna];
  else if (filteredColors.includes(warna)) filteredColors = filteredColors.filter(w=>w!==warna);
  else filteredColors.push(warna);
  // visually mark buttons
  const buttons = document.querySelectorAll('#buttonSlicer button');
  buttons.forEach(b => {
    b.style.opacity =
      filteredColors && filteredColors.length>0 && !filteredColors.includes(b.textContent)
        ? '0.35'
        : '1';
  });
  // update visuals
  renderChart();
  renderTreemap();
  renderMatrix();
  renderRecommendations(lastCandidates.slice(0,20));
}

/* Recommendations UI */
function renderRecommendations(list){
  const wrap = $('recommendations');
  wrap.innerHTML = '';

  if (!list || list.length === 0) {
    wrap.innerHTML = '<div class="muted small">Tidak ada rekomendasi — generate dulu.</div>';
    $('exportSelected').disabled = true;
    return;
  }

  // karena sekarang tidak ada "Pilih", tombol export otomatis aktif
  $('exportSelected').disabled = false;

  list.forEach((s, i) => {
    const el = document.createElement('div');
    el.className = 'flex items-start gap-4 cardHover panel';

    el.innerHTML = `
      <div style="flex:1">
        <div class="font-semibold">#${i+1} — ${s.saving.toFixed(2)}% hemat</div>
        <div class="muted small">
          Energi avg: ${s.avgE.toFixed(2)} — Hasil avg: ${s.avgH.toFixed(2)}
        </div>
        <div class="mt-2">
          ${s.combo.map(c => `<span class="chip">${c.warna} • ${c.jam}h</span>`).join('')}
        </div>
      </div>
      <div class="flex flex-col gap-2">
        <button class="btn bg-slate-200 rounded small detailsBtn">Detail</button>
      </div>
    `;

    wrap.appendChild(el);

    el.querySelector('.detailsBtn').addEventListener('click', () => {
      alert(
        `Detail jadwal:\n` +
        s.combo.map(c => `${c.warna} — ${c.jam} jam`).join('\n') +
        `\nEnergi avg: ${s.avgE.toFixed(2)}` +
        `\nHasil avg: ${s.avgH.toFixed(2)}` +
        `\nPenghematan: ${s.saving.toFixed(2)}%`
      );
    });
  });
}
/* Generate engine */
function generateSchedules(){
  if (data.length === 0) { alert('Upload atau load sample dulu.'); return; }
  // params
  const T = parseFloat($('totalHours').value) || 24;
  const step = parseFloat($('step').value) || 1;
  const maxColors = parseInt($('maxColors').value) || 2;
  const method = $('method').value;
  const target = parseFloat($('target').value) || 15;
  const baselineObj = computeBaseline();
  if (!baselineObj) { alert('Baseline error'); return; }
  // generate
  const colors = data.map(d=>({...d}));
  const stepCount = Math.round(T / step);
  const candidates = [];

  if (method === 'exhaustive' && maxColors <= 2 && colors.length <= 24) {
    // single
    if (maxColors >= 1){
      colors.forEach(c => {
        const avgE = c.energi, avgH = c.hasil;
        const saving = ((baselineObj.energi - avgE)/baselineObj.energi)*100;
        const ok = saving >= target && avgH >= baselineObj.hasil - 1e-9;
        candidates.push({combo:[{warna:c.warna_LED,jam:T}], avgE, avgH, saving, ok});
      });
    }
    // pairs
    for (let i=0;i<colors.length;i++){
      for (let j=i;j<colors.length;j++){
        const c1 = colors[i], c2 = colors[j];
        for (let a=0;a<=stepCount;a++){
          const t1 = Math.round(a*step*100)/100;
          const t2 = Math.round((T - t1)*100)/100;
          if (t1===0 && t2===0) continue;
          const avgE = (c1.energi*t1 + c2.energi*t2)/T;
          const avgH = (c1.hasil*t1 + c2.hasil*t2)/T;
          const saving = ((baselineObj.energi - avgE)/baselineObj.energi)*100;
          const ok = saving >= target && avgH >= baselineObj.hasil - 1e-9;
          candidates.push({
            combo:[
              ...(t1>0?[{warna:c1.warna_LED,jam:t1}]:[]),
              ...(t2>0?[{warna:c2.warna_LED,jam:t2}]:[])
            ],
            avgE,
            avgH,
            saving,
            ok
          });
        }
      }
    }
  } else {
    // heuristic/random sampling
    const iterations = 1200;
    for (let it=0; it<iterations; it++){
      const k = Math.min(maxColors, Math.max(1, Math.floor(Math.random()*maxColors)+1));
      const idxs = [];
      while (idxs.length < k) {
        const idx = Math.floor(Math.random()*colors.length);
        if (!idxs.includes(idx)) idxs.push(idx);
      }
      const pick = idxs.map(i=>colors[i]);
      // split T into k random parts in step count
      const parts = new Array(k).fill(0);
      let remaining = stepCount;
      for (let i=0;i<k-1;i++){
        const take = Math.floor(Math.random()*(remaining+1));
        parts[i]=take;
        remaining-=take;
      }
      parts[k-1]=remaining;
      const durations = parts.map(p=>Math.round(p*step*100)/100);
      let avgE=0, avgH=0;
      for (let i=0;i<k;i++){
        avgE += pick[i].energi * durations[i];
        avgH += pick[i].hasil * durations[i];
      }
      avgE /= T; avgH /= T;
      const saving = ((baselineObj.energi - avgE)/baselineObj.energi)*100;
      const ok = saving >= target && avgH >= baselineObj.hasil - 1e-9;
      candidates.push({
        combo: pick.map((p,i)=>({ warna: p.warna_LED, jam: durations[i] })),
        avgE,
        avgH,
        saving,
        ok
      });
    }
    // quick greedy improvement (small pass)
    for (let cIdx=0;cIdx<candidates.length;cIdx++){
      let cand = candidates[cIdx];
      cand.combo.forEach((slot, sIdx) => {
        data.forEach(dAlt => {
          const newCombo = cand.combo.map((x,ii) =>
            ii===sIdx ? {warna: dAlt.warna_LED, jam: x.jam} : x
          );
          let avgE = 0, avgH = 0;
          newCombo.forEach(nc => {
            const row = data.find(r => r.warna_LED === nc.warna);
            avgE += row.energi * nc.jam;
            avgH += row.hasil * nc.jam;
          });
          avgE /= T; avgH /= T;
          const saving = ((baselineObj.energi - avgE)/baselineObj.energi)*100;
          if (saving > cand.saving) cand = {...cand, combo: newCombo, avgE, avgH, saving};
        });
      });
      candidates[cIdx] = cand;
    }
  }

  const winners = candidates
    .filter(c => c.ok)
    .sort((a,b) => (b.saving - a.saving) || (b.avgH - a.avgH));
  lastCandidates = winners;
  renderRecommendations(winners.slice(0,30));
  $('status').textContent = `${winners.length} jadwal memenuhi syarat (target ${target}%).`;
}

/* Export selected */
$('exportSelected').addEventListener('click', ()=> {
  const s = selectedSchedule || lastCandidates[0];
  if (!s) return alert('Pilih jadwal dulu');
  const csv = [
    'combo,avgE,avgH,saving',
    `${s.combo.map(c=>`${c.warna}:${c.jam}`).join('|')},${s.avgE.toFixed(6)},${s.avgH.toFixed(6)},${s.saving.toFixed(6)}`
  ].join('\n');
  const blob = new Blob([csv], {type:'text/csv'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href=url;
  a.download='jadwal_selected.csv';
  a.click();
  URL.revokeObjectURL(url);
});

/* Manual builder */
$('addRow').addEventListener('click', ()=> {
  if (!data || data.length === 0) {
    return alert('Data kosong — silakan Load Sample atau upload CSV terlebih dahulu.');
  }
  const wrap = $('manualRows');
  const row = document.createElement('div'); row.className = 'flex gap-2 items-center';
  const sel = document.createElement('select'); sel.className = 'form-input'; sel.style.width='180px';
  data.forEach(d => {
    const o = document.createElement('option');
    o.value=d.warna_LED;
    o.textContent = d.warna_LED;
    sel.appendChild(o);
  });
  const num = document.createElement('input');
  num.type='number';
  num.step='0.5';
  num.className='form-input';
  num.value='1';
  num.style.width='100px';
  const rem = document.createElement('button'); rem.textContent='Hapus'; rem.className='btn bg-red-500 text-white rounded';
  rem.addEventListener('click', ()=> row.remove());
  row.appendChild(sel); row.appendChild(num); row.appendChild(rem);
  wrap.appendChild(row);
});

/* Validate manual */
$('validateManual').addEventListener('click', ()=> {
  const rows = Array.from(document.querySelectorAll('#manualRows .flex'));
  if (rows.length === 0) return alert('Tambahkan baris terlebih dahulu');
  const T = parseFloat($('totalHours').value) || 24;
  let total = 0; const combo = [];
  rows.forEach(r => {
    const color = r.querySelector('select').value;
    const jam = parseFloat(r.querySelector('input').value) || 0;
    total += jam; combo.push({warna: color, jam});
  });
  if (Math.abs(total - T) > 1e-6) return alert(`Total jam harus ${T}. Saat ini ${total}`);
  // compute avg
  let avgE=0, avgH=0;
  combo.forEach(c=> {
    const row = data.find(d=>d.warna_LED===c.warna);
    avgE += row.energi * c.jam;
    avgH += row.hasil * c.jam;
  });
  avgE /= T; avgH /= T;
  alert(`Manual valid: Energi avg ${avgE.toFixed(2)}, Hasil avg ${avgH.toFixed(2)}`);
});

/* Save profile */
$('saveProfile').addEventListener('click', ()=> {
  const name = prompt('Nama profil:'); if (!name) return;
  const rows = Array.from(document.querySelectorAll('#manualRows .flex'))
    .map(r => ({
      warna: r.querySelector('select').value,
      jam: parseFloat(r.querySelector('input').value) || 0
    }));
  const profiles = JSON.parse(localStorage.getItem('led_profiles') || '[]');
  profiles.push({name, rows});
  localStorage.setItem('led_profiles', JSON.stringify(profiles));
  renderProfiles();
});

/* Profiles render */
function renderProfiles(){
  const wrap = $('profiles'); wrap.innerHTML = '';
  const profiles = JSON.parse(localStorage.getItem('led_profiles') || '[]');
  if (profiles.length===0){
    wrap.innerHTML = '<div class="muted small">Belum ada profil tersimpan.</div>';
    return;
  }
  profiles.forEach((p,idx) => {
    const el = document.createElement('div'); el.className='flex items-center justify-between';
    el.innerHTML = `<div><b>${p.name}</b><div class="muted small">${p.rows.map(r=>`${r.warna} ${r.jam}h`).join(' • ')}</div></div>`;
    const btns = document.createElement('div');
    const load = document.createElement('button'); load.className='btn bg-navy-600 text-white rounded'; load.textContent='Load';
    load.addEventListener('click', ()=> loadProfile(p));
    const del = document.createElement('button'); del.className='btn bg-yellow-500 text-white rounded ml-2'; del.textContent='Del';
    del.addEventListener('click', ()=> {
      if(confirm('Hapus profil?')) {
        profiles.splice(idx,1);
        localStorage.setItem('led_profiles', JSON.stringify(profiles));
        renderProfiles();
      }
    });
    btns.appendChild(load); btns.appendChild(del); el.appendChild(btns); wrap.appendChild(el);
  });
}

/* load profile */
function loadProfile(p){
  $('manualRows').innerHTML='';
  p.rows.forEach(r => {
    $('addRow').click();
    const last = document.querySelector('#manualRows .flex:last-child');
    last.querySelector('select').value = r.warna;
    last.querySelector('input').value = r.jam;
  });
}

/* Load sample */
$('loadSample').addEventListener('click', ()=> {
  data = [
    {warna_LED:'Biru', energi:130, hasil:88},
    {warna_LED:'Merah', energi:100, hasil:90},
    {warna_LED:'Putih', energi:115, hasil:89},
    {warna_LED:'Hijau', energi:95, hasil:87},
    {warna_LED:'Kuning', energi:105, hasil:86},
    {warna_LED:'Magenta', energi:108, hasil:88}
  ];
  populateBaselineCustom();
  updateSummary();
});

/* Clear */
$('clear').addEventListener('click', ()=> {
  data=[];
  rawRows=[];
  updateSummary();
  $('manualRows').innerHTML='';
  $('recommendations').innerHTML='';
  lastCandidates=[];
  selectedSchedule=null;
  $('exportSelected').disabled=true;
});

/* File upload */
$('fileInput').addEventListener('change', async (e) => {
  const f = e.target.files[0]; if (!f) return;
  const text = await f.text();
  const {hdr, rows} = parseCSV(text);
  rawRows = rows;
  const ok = mapAndAggregate(hdr, rows);
  if (!ok) return;
  populateBaselineCustom();
  updateSummary();
});

/* populate baseline custom */
function populateBaselineCustom(){
  const sel = $('baselineCustom'); sel.innerHTML = '';
  data.forEach(d => {
    const o = document.createElement('option');
    o.value = d.warna_LED;
    o.textContent = d.warna_LED;
    sel.appendChild(o);
  });
}

/* baseline selector show/hide */
$('baseline').addEventListener('change', ()=> {
  $('baselineCustom').classList.toggle('hidden', $('baseline').value !== 'custom');
});

/* keyboard shortcut generate */
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'g') {
    $('generateBtn').click();
    e.preventDefault();
  }
});

/* generate button */
$('generateBtn').addEventListener('click', ()=> {
  generateSchedules();
});

/* explain toggle: no automatic explanation — only manual */
$('explainToggle').addEventListener('click', ()=> {
  if ($('explainToggle').textContent.includes('Tampilkan')) {
    if (!lastCandidates || lastCandidates.length === 0) {
      return alert('Generate dulu untuk melihat penjelasan.');
    }
    const s = lastCandidates[0];
    const baseline = computeBaseline();
    alert(`Penjelasan (manual):\nBaseline: ${baseline.warna_LED || baseline.label}\nTop candidate penghematan: ${s.saving.toFixed(2)}%\nEnergi avg: ${s.avgE.toFixed(2)}\nHasil avg: ${s.avgH.toFixed(2)}\n\n(Catatan: penjelasan ini ditampilkan hanya ketika diminta.)`);
    $('explainToggle').textContent = 'Sembunyikan Penjelasan';
  } else {
    $('explainToggle').textContent = 'Tampilkan Penjelasan';
  }
});

/* baseline custom population when data changes */
function ensureUI(){
  $('builderTotal').textContent = $('totalHours').value;
}
setInterval(ensureUI, 800);
function syncChips(){
  const t = $('target');
  const th = $('totalHours');
  const m = $('maxColors');
  if (!$('chipTarget')) return; // kalau HTML-nya belum ada

  $('chipTarget').textContent = (t.value || '0') + '%';
  $('chipJam').textContent = th.value || '0';
  $('chipMax').textContent = m.value || '0';
}

['target','totalHours','maxColors'].forEach(id => {
  $(id).addEventListener('input', syncChips);
  $(id).addEventListener('change', syncChips);
});

syncChips();


/* fill profiles on load */
renderProfiles();

/* ensure baseline custom updated when baseline changes */
$('baseline').addEventListener('change', ()=> populateBaselineCustom());

/* default empty visuals */
updateSummary();

/* =============
   Minor robustness: ensure treemap updates on resize
   ============= */
window.addEventListener('resize', ()=> {
  renderTreemap();
  renderChart();
});

/* Header nav: ganti tab aktif + scroll ke section */
document.querySelectorAll('.nav-item[data-target]').forEach(btn => {
  btn.addEventListener('click', () => {
    
    // Aktifkan tab yang diklik
    document.querySelectorAll('.nav-item').forEach(b => {
      b.classList.remove('nav-item-active');
    });
    btn.classList.add('nav-item-active');

    // Scroll halus ke target section
    const targetId = btn.getAttribute('data-target');
    const target = document.getElementById(targetId);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
});


/* ========
   End
   ======== */