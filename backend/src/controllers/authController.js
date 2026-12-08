// Controllers: read validated input, call the service, send the response. No SQL here.
const authService = require("../services/authService");

async function register(req, res) {
  res.status(201).json(await authService.register(req.valid.body));
}

async function login(req, res) {
  res.json(await authService.login(req.valid.body));
}

async function me(req, res) {
  res.json({ user: await authService.getMe(req.user.id) });
}

module.exports = { register, login, me };
