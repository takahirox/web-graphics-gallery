const experiments = [
  {
    path: 'cathedral/',
    title: 'The Light Cathedral',
    description:
      'Follow light from stained glass across the vaults and split sunlight through a floating prism.',
    preview: 'preview.jpg',
    techniques: ['WebGPU', 'C++', 'WASM'],
  },
];

for (const [i, experiment] of experiments.entries()) {
  const card = document.querySelector('template').content.cloneNode(true);
  const link = card.querySelector('a');
  link.href = experiment.path;
  link.querySelector('img').src = experiment.path + experiment.preview;
  link.querySelector('h2').textContent = experiment.title;
  link.querySelector('p').textContent = experiment.description;
  link.querySelector('.meta').textContent = [
    String(i + 1).padStart(2, '0'),
    ...experiment.techniques,
  ].join('  /  ');
  document.querySelector('section').append(card);
}
