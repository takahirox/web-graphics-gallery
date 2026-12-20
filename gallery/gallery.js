const experiments = [
  {
    path: 'cathedral/',
    title: 'The Light Cathedral',
    description:
      'Follow light from stained glass across the vaults and split sunlight through a floating prism.',
    preview: 'preview.jpg',
    techniques: ['WebGPU', 'C++', 'WASM'],
  },
  {
    path: 'fluid-laboratory/',
    title: 'The Fluid Laboratory',
    description:
      'Stir a tide of clear water and send it curling over a polished brass sphere.',
    preview: 'preview.jpg',
    techniques: ['Rust', 'WASM', 'WebGPU'],
  },
  {
    path: 'horizon-circuit/',
    title: 'The Horizon Circuit',
    description:
      'Drift through sunset bends on a mountain coast and chase the ghost of your fastest lap.',
    preview: 'preview.jpg',
    techniques: ['Rust', 'WASM', 'WebGPU'],
  },
  {
    path: 'spatial-atelier/',
    title: 'The Spatial Atelier',
    description:
      'Arrange a collection of furniture in a sunlit studio or bring it into your room on supported AR devices.',
    preview: 'preview.jpg',
    techniques: ['Rust', 'WebGPU', 'WebXR'],
  },
  {
    path: 'hidden-treasure/',
    title: 'The Hidden Treasure',
    description:
      'Hide jeweled coffers in your room and pass the phone, or hunt around a velvet sofa in the simulated parlor.',
    preview: 'preview.jpg',
    techniques: ['Rust', 'WebGPU', 'WebXR'],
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
