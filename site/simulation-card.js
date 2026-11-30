export function createSimulationCard(simulation) {
  const card = document.createElement('section');
  card.className = 'simulation-card';
  card.setAttribute('aria-label', simulation.kind === 'historical_pool' ? 'Reconstituição com dados históricos do Altside' : simulation.kind === 'lending' ? 'Risco de lending calculado com dados do Altside' : 'Prévia calculada pelo Altside');
  const eyebrow = document.createElement('span');
  eyebrow.className = 'simulation-eyebrow';
  eyebrow.textContent = simulation.kind === 'options' ? 'OPÇÕES · DERIBIT' : simulation.kind === 'hedge' ? 'SIMULAÇÃO · HEDGE LAB' : simulation.kind === 'lending' ? 'RISCO · AAVE V3'
    : simulation.kind === 'historical_pool' ? 'HISTÓRICO · DADOS ALTSIDE'
    : simulation.source.engine.startsWith('Alt-IA') ? 'ESTIMATIVA · PREÇO ALTSIDE' : 'PRÉVIA · MOTOR ALTSIDE';
  const title = document.createElement('h3');
  title.textContent = simulation.title;
  const subtitle = document.createElement('p');
  subtitle.className = 'simulation-subtitle';
  subtitle.textContent = simulation.subtitle;
  const grid = document.createElement('dl');
  grid.className = 'simulation-metrics';
  simulation.metrics.forEach((metric) => {
    const cell = document.createElement('div');
    const label = document.createElement('dt');
    label.textContent = metric.label;
    const value = document.createElement('dd');
    value.textContent = metric.value;
    cell.append(label, value);
    grid.append(cell);
  });
  let scenarioBlock = null;
  if (simulation.scenarios?.rows?.length) {
    scenarioBlock = document.createElement('div');
    scenarioBlock.className = 'simulation-scenario-block';
    const table = document.createElement('table');
    table.className = 'simulation-scenarios';
    const caption = document.createElement('caption');
    caption.textContent = simulation.scenarios.caption || `📊 Se o preço de ${simulation.scenarios.base_symbol} mudar · valores em ${simulation.scenarios.unit}`;
    const head = document.createElement('thead');
    const headerRow = document.createElement('tr');
    (simulation.scenarios.headers || [simulation.kind === 'historical_pool' ? 'Data' : 'Cenário', 'Preço', 'Valor', 'Ganho/perda']).forEach((label) => {
      const heading = document.createElement('th');
      heading.scope = 'col';
      heading.textContent = label;
      headerRow.append(heading);
    });
    head.append(headerRow);
    const body = document.createElement('tbody');
    simulation.scenarios.rows.forEach((row) => {
      const tr = document.createElement('tr');
      tr.className = `scenario-${row.tone}`;
      [row.label, row.price, row.value, row.pnl].forEach((value, index) => {
        const cell = document.createElement(index === 0 ? 'th' : 'td');
        if (index === 0) cell.scope = 'row';
        cell.textContent = value;
        tr.append(cell);
      });
      body.append(tr);
    });
    table.append(caption, head, body);
    const note = document.createElement('p');
    note.className = 'simulation-scenario-note';
    note.textContent = simulation.scenarios.note;
    scenarioBlock.append(table, note);
  }
  const provenance = document.createElement('div');
  provenance.className = 'simulation-provenance';
  const block = document.createElement('span');
  block.textContent = simulation.kind === 'options' ? 'Dados públicos · Deribit' : simulation.kind === 'hedge' ? 'Cenário hipotético · motor Altside' : simulation.source.kind === 'lending_live' ? 'Mercado atualizado'
    : simulation.source.kind === 'historical_candles'
    ? `Velas ${new Date(simulation.source.period_start * 1000).toLocaleDateString('pt-BR', { timeZone: 'UTC' })}–${new Date(simulation.source.period_end * 1000).toLocaleDateString('pt-BR', { timeZone: 'UTC' })}`
    : `${simulation.source.source_label} #${simulation.source.block_number.toLocaleString('pt-BR')}`;
  const captured = document.createElement('time');
  const capturedDate = new Date(simulation.source.captured_at);
  captured.textContent = Number.isNaN(capturedDate.getTime()) ? 'Captura recente' : `Capturado ${capturedDate.toLocaleString('pt-BR')}`;
  provenance.append(block, captured);
  const notes = document.createElement('p');
  notes.className = 'simulation-notes';
  notes.textContent = [...simulation.assumptions, simulation.source.validity].filter(Boolean).join(' · ');
  const link = document.createElement('a');
  link.className = 'simulation-open';
  link.href = simulation.url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = 'Abrir simulador Altside ↗';
  card.append(eyebrow, title, subtitle, grid);
  if (scenarioBlock) card.append(scenarioBlock);
  for (const extra of simulation.extra_tables || []) {
    if (!extra.rows?.length) continue;
    const section = document.createElement('div'); section.className = 'simulation-scenario-block';
    const table = document.createElement('table'); table.className = 'simulation-scenarios';
    const caption = document.createElement('caption'); caption.textContent = extra.caption; table.append(caption);
    const head = document.createElement('thead'); const headerRow = document.createElement('tr');
    extra.headers.forEach((label) => { const th = document.createElement('th'); th.scope = 'col'; th.textContent = label; headerRow.append(th); });
    head.append(headerRow); table.append(head);
    const body = document.createElement('tbody');
    extra.rows.forEach((row) => { const tr = document.createElement('tr'); tr.className = `scenario-${row.tone}`;
      [row.label, row.price, row.value, row.pnl].forEach((value, index) => { const cell = document.createElement(index ? 'td' : 'th');
        if (!index) cell.scope = 'row'; cell.textContent = value; tr.append(cell); }); body.append(tr); });
    table.append(body); section.append(table);
    if (extra.note) { const note = document.createElement('p'); note.className = 'simulation-scenario-note'; note.textContent = extra.note; section.append(note); }
    card.append(section);
  }
  card.append(provenance, notes);
  if (!['hedge','options'].includes(simulation.kind)) card.append(link);
  return card;
}

