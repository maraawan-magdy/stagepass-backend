const getCountdown = (req, res) => {
  const releaseAt = process.env.DOOMSDAY_RELEASE_AT || '2026-12-16T00:00:00+02:00';
  const releaseTime = Date.parse(releaseAt);

  if (Number.isNaN(releaseTime)) {
    return res.status(500).json({ message: 'Countdown is not configured' });
  }

  const now = Date.now();
  const secondsLeft = Math.max(0, Math.floor((releaseTime - now) / 1000));

  return res.status(200).json({
    title: 'Avengers: Doomsday',
    release_at: new Date(releaseTime).toISOString(),
    server_time: new Date(now).toISOString(),
    seconds_left: secondsLeft,
    released: secondsLeft === 0
  });
};

module.exports = { getCountdown };