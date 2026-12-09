const catalog = require("../services/catalogService");

async function listCities(req, res) {
  res.json({ cities: await catalog.listCities() });
}

async function listMovies(req, res) {
  res.json({ movies: await catalog.listMovies() });
}

async function getMovie(req, res) {
  res.json({ movie: await catalog.getMovie(req.valid.params.id) });
}

async function listShowsForMovie(req, res) {
  res.json({ shows: await catalog.listShowsForMovie(req.valid.params.id, req.valid.query) });
}

async function getShow(req, res) {
  res.json({ show: await catalog.getShow(req.valid.params.id) });
}

async function getSeatMap(req, res) {
  res.json({ showId: req.valid.params.id, seats: await catalog.getSeatMap(req.valid.params.id) });
}

module.exports = { listCities, listMovies, getMovie, listShowsForMovie, getShow, getSeatMap };
