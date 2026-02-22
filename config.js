// Put your SMTP credentials here for testing.
// config.js
module.exports = {
  smtp: {
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user: "demidkinanton883@gmail.com", pass: "cyhtgkcwmrvawzoo" }
  },
  siteUrl: "http://localhost:3000",
  sessionSecret: "replace_this_with_a_long_random_string"
};
