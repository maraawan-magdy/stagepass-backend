1. verifyAdmin is broken. It checks the role inside a callback, then calls next() outside it anyway. So a normal user gets the 403 message and the admin route still runs. The check does nothing.

2. models/User.js has three users with plaintext passwords. It is a leftover file, not used anywhere, but it must not stay in your repo.

3. The rate limit is 5 requests per 15 minutes on every route. That is what would lock you out while testing. It should be loose everywhere and strict only on login and signup.

4. The cookie is secure:false and sameSite:'lax'. It should be secure:true and sameSite:'strict'.

5. Register sends the token back in the JSON body. The token should live only in the HttpOnly cookie, otherwise JavaScript can read it and HttpOnly protects nothing.

6. CORS is hardcoded to http://127.0.0.1:5500. Any other port breaks it. Serving the frontend from the backend removes CORS entirely.