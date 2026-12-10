mountPlayers(() => document.querySelectorAll('[data-ll-player]'), root => ({
  podcastOrigin: 'https://www.listenlater.net',
  status: signal => fetch(root.dataset.status, {cache: 'no-store', signal}),
  play: signal => fetch(root.dataset.play, {method: 'POST', cache: 'no-store', headers: {'X-LL-Intent': 'play'}, signal}),
  saveIntent: signal => fetch(root.dataset.save, {method: 'POST', cache: 'no-store', headers: {'X-LL-Intent': 'save-intent'}, signal})
}), {theme: true});
