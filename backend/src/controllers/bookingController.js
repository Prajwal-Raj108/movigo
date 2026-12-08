const holdService = require("../services/holdService");
const bookingService = require("../services/bookingService");

// POST /api/shows/:id/holds — user id from the JWT, show id from the URL, seats from the body.
async function createHold(req, res) {
  const booking = await holdService.holdSeats({
    userId: req.user.id,
    showId: req.valid.params.id,
    seatIds: req.valid.body.seatIds,
  });
  res.status(201).json({ booking });
}

async function listMine(req, res) {
  res.json({ bookings: await bookingService.listBookingsForUser(req.user.id) });
}

async function getOne(req, res) {
  res.json({ booking: await bookingService.getBookingForUser(req.user.id, req.valid.params.id) });
}

async function releaseHold(req, res) {
  res.json({ booking: await bookingService.releaseHold(req.user.id, req.valid.params.id) });
}

async function cancel(req, res) {
  res.json({ booking: await bookingService.cancelBooking(req.user.id, req.valid.params.id) });
}

module.exports = { createHold, listMine, getOne, releaseHold, cancel };
