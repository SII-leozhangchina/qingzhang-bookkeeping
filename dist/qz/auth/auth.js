import { safeNext } from '../shared/session.js';
const query = new URLSearchParams(location.search);
const link = document.getElementById('continue');
link.href = safeNext(query.get('next'), query.get('lang') === 'zh' ? '/app/?lang=zh' : '/app/');
link.addEventListener('click', () => sessionStorage.removeItem('mac-signed-out'));
if (sessionStorage.getItem('mac-signed-out') !== 'yes') location.replace(link.href);
