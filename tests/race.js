const BASE = 'http://localhost:5000';

const login = async (email, password) => {
  const response = await fetch(BASE + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email, password: password })
  });

  if (!response.ok) {
    throw new Error('Login failed for ' + email + ', status ' + response.status);
  }

  const cookies = response.headers.getSetCookie();
  const jwt = cookies.map((item) => item.split(';')[0]).find((item) => item.startsWith('jwt='));

  if (!jwt) {
    throw new Error('No jwt cookie returned for ' + email);
  }

  return jwt;
};

const pickFreeSeat = async (eventId) => {
  const response = await fetch(BASE + '/api/events/' + eventId + '/seats');
  const seats = await response.json();
  const free = seats.find((seat) => seat.status === 'AVAILABLE');

  if (!free) {
    throw new Error('No available seat on event ' + eventId);
  }

  return free.seat_id;
};

const hold = async (cookie, eventId, seatId) => {
  const response = await fetch(BASE + '/api/events/' + eventId + '/holds', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ seat_ids: [seatId] })
  });

  return response.status;
};

const main = async () => {
  const args = process.argv.slice(2);

  if (args.length < 4) {
    console.log('Usage: node tests/race.js emailA passwordA emailB passwordB');
    process.exit(1);
  }

  const eventId = Number(process.env.EVENT_ID) || 2;

  const cookieA = await login(args[0], args[1]);
  const cookieB = await login(args[2], args[3]);
  const seatId = await pickFreeSeat(eventId);

  console.log('Two users are racing for seat ' + seatId + ' on event ' + eventId);

  const results = await Promise.all([
    hold(cookieA, eventId, seatId),
    hold(cookieB, eventId, seatId)
  ]);

  console.log('Status codes: ' + results.join(' and '));

  const wins = results.filter((status) => status === 200).length;
  const losses = results.filter((status) => status === 409).length;

  if (wins === 1 && losses === 1) {
    console.log('PASS: exactly one user got the seat, the other was rejected');
    return;
  }

  console.log('FAIL: the seat was given to ' + wins + ' users');
  process.exit(1);
};

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
