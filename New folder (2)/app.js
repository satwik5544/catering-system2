// app.js
// Shared JS for index.html, admin.html, user.html
// Relies on global `auth`, `db`, `appLog`, and `__FIREBASE_INITIALIZED__` from firebase.js

(function () {
  const ready = () => document.readyState === "complete" || document.readyState === "interactive";
  if (!ready()) document.addEventListener("DOMContentLoaded", onLoad);
  else onLoad();

  function onLoad() {
    // If firebase isn't initialized, disable interactive elements and show a clear message.
    if (!window.__FIREBASE_INITIALIZED__) {
      const forms = document.querySelectorAll("form, button, input, select");
      forms.forEach(el => (el.disabled = true));
      const banners = document.querySelectorAll("#errorBanner");
      banners.forEach(b => {
        b.style.display = "block";
        b.textContent = "App disabled: Firebase not configured. Open firebase.js and add your project config.";
      });
      return;
    }

    appLog("app_loaded", { page: location.pathname });

    // Common UI hooks
    const logoutBtn = document.getElementById("logoutBtn");
    if (logoutBtn) {
      logoutBtn.addEventListener("click", () => {
        auth.signOut()
          .then(() => {
            appLog("sign_out", { by: auth.currentUser ? auth.currentUser.uid : null });
            window.location.href = "index.html";
          })
          .catch(err => showError("Logout failed: " + err.message));
      });
    }

    // Page-specific initializations
    if (document.getElementById("loginForm")) initAuthForms();
    if (document.getElementById("productForm")) initAdmin();
    if (document.getElementById("productList")) initUserArea();

    // Monitor auth state (simple redirect guard)
    auth.onAuthStateChanged(user => {
      if (!user) return; // not signed in
      // If on index page after sign in, redirect based on role stored in Firestore
      if (location.pathname.endsWith("index.html") || location.pathname === "/") {
        db.collection("users").doc(user.uid).get().then(doc => {
          if (!doc.exists) {
            showError("Profile missing. Contact admin.");
            return;
          }
          const role = doc.data().role;
          appLog("redirect_by_role", { uid: user.uid, role });
          if (role === "admin") location.href = "admin.html";
          else location.href = "user.html";
        }).catch(e => {
          showError("Failed to fetch profile: " + e.message);
        });
      }
    });
  }

  // ---------- AUTH (login/register)
  function initAuthForms() {
    const loginForm = document.getElementById("loginForm");
    const registerForm = document.getElementById("registerForm");
    const toRegister = document.getElementById("toRegister");
    const toLogin = document.getElementById("toLogin");
    const loginCard = document.getElementById("loginCard");
    const registerCard = document.getElementById("registerCard");

    toRegister && toRegister.addEventListener("click", e => {
      e.preventDefault();
      loginCard.style.display = "none";
      registerCard.style.display = "block";
    });
    toLogin && toLogin.addEventListener("click", e => {
      e.preventDefault();
      registerCard.style.display = "none";
      loginCard.style.display = "block";
    });

    // Register
    registerForm && registerForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = (document.getElementById("regName") || {}).value?.trim();
      const email = (document.getElementById("regEmail") || {}).value?.trim();
      const password = (document.getElementById("regPassword") || {}).value;
      const role = (document.getElementById("regRole") || {}).value;
      if (!name || !email || !password || !role) return showError("Please fill all fields.");

      appLog("register_attempt", { email, role });
      auth.createUserWithEmailAndPassword(email, password)
        .then(uc => {
          const uid = uc.user.uid;
          // create user profile in Firestore
          return db.collection("users").doc(uid).set({ name, email, role, createdAt: new Date() })
            .then(() => {
              appLog("register_success", { uid, email, role });
              alert("Registration successful! Please login.");
              // switch to login view
              document.getElementById("registerForm").reset();
              document.getElementById("registerCard").style.display = "none";
              document.getElementById("loginCard").style.display = "block";
            });
        })
        .catch(err => {
          appLog("register_failed", { email, error: err.message });
          showError("Registration failed: " + err.message);
        });
    });

    // Login
    loginForm && loginForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const email = (document.getElementById("loginEmail") || {}).value?.trim();
      const password = (document.getElementById("loginPassword") || {}).value;
      if (!email || !password) return showError("Please enter email and password.");

      appLog("login_attempt", { email });
      auth.signInWithEmailAndPassword(email, password)
        .then(uc => {
          appLog("login_success", { uid: uc.user.uid });
          // redirect will be handled in onAuthStateChanged
        })
        .catch(err => {
          appLog("login_failed", { email, error: err.message });
          showError("Login failed: " + err.message);
        });
    });
  }

  // ---------- ADMIN
  function initAdmin() {
    // Guard: ensure only admins view admin.html
    auth.onAuthStateChanged(user => {
      if (!user) return;
      db.collection("users").doc(user.uid).get().then(doc => {
        if (!doc.exists || doc.data().role !== "admin") {
          appLog("admin_access_denied", { uid: user.uid });
          alert("Access denied. Admins only.");
          auth.signOut().then(() => location.href = "index.html");
          return;
        }
        // load products and orders
        loadAllProducts();
        loadAllOrders();
      });
    });

    const productForm = document.getElementById("productForm");
    if (productForm) {
      productForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const name = document.getElementById("productName").value.trim();
        const price = parseFloat(document.getElementById("productPrice").value);
        if (!name || isNaN(price)) return showError("Provide valid name and price.");
        appLog("add_product_attempt", { name, price });
        db.collection("products").add({ name, price, createdAt: new Date() })
          .then(() => {
            appLog("add_product_success", { name, price });
            productForm.reset();
            loadAllProducts();
          })
          .catch(err => {
            appLog("add_product_failed", { error: err.message });
            showError("Failed to add product: " + err.message);
          });
      });
    }

    window.removeProduct = function (id) {
      if (!confirm("Remove product?")) return;
      db.collection("products").doc(id).delete()
        .then(() => {
          appLog("remove_product", { id });
          loadAllProducts();
        })
        .catch(err => showError("Remove failed: " + err.message));
    };

    window.confirmOrder = function (id) {
      db.collection("orders").doc(id).update({ status: "confirmed" })
        .then(() => {
          appLog("confirm_order", { id });
          loadAllOrders();
        })
        .catch(err => showError("Confirm failed: " + err.message));
    };

    function loadAllProducts() {
      const allProducts = document.getElementById("allProducts");
      allProducts.innerHTML = "Loading...";
      db.collection("products").orderBy("createdAt", "desc").get()
        .then(snap => {
          allProducts.innerHTML = "";
          if (snap.empty) allProducts.innerHTML = "<p>No products.</p>";
          snap.forEach(doc => {
            const d = doc.data();
            const div = document.createElement("div");
            div.className = "listRow";
            div.innerHTML = `<strong>${escapeHtml(d.name)}</strong> - ₹${d.price.toFixed(2)} 
              <button onclick="removeProduct('${doc.id}')">Remove</button>`;
            allProducts.appendChild(div);
          });
        })
        .catch(err => showError("Failed loading products: " + err.message));
    }

    function loadAllOrders() {
      const allOrders = document.getElementById("allOrders");
      allOrders.innerHTML = "Loading...";
      db.collection("orders").orderBy("createdAt", "desc").get()
        .then(snap => {
          allOrders.innerHTML = "";
          if (snap.empty) allOrders.innerHTML = "<p>No orders.</p>";
          snap.forEach(doc => {
            const d = doc.data();
            const div = document.createElement("div");
            div.className = "listRow";
            div.innerHTML = `
              <p><strong>Order ID:</strong> ${doc.id}</p>
              <p><strong>User:</strong> ${d.userId}</p>
              <p><strong>Total:</strong> ₹${(d.total || 0).toFixed(2)}</p>
              <p><strong>Status:</strong> ${d.status || "pending"}</p>
              <button onclick="confirmOrder('${doc.id}')">Confirm</button>
              <hr/>`;
            allOrders.appendChild(div);
          });
        })
        .catch(err => showError("Failed loading orders: " + err.message));
    }
  }

  // ---------- USER area
  function initUserArea() {
    // Guard: ensure only users or admins can visit
    auth.onAuthStateChanged(user => {
      if (!user) {
        // redirect to login
        location.href = "index.html";
        return;
      }
      // load user specific data
      loadProducts();
      loadOrdersForUser();
    });

    // Cart in-memory
    window.cart = [];

    window.addToCart = function (id, name, price) {
      const existing = window.cart.find(i => i.id === id);
      if (existing) existing.quantity++;
      else window.cart.push({ id, name, price, quantity: 1 });
      renderCart();
    };

    document.getElementById("placeOrderBtn")?.addEventListener("click", () => {
      if (window.cart.length === 0) return showError("Cart empty.");
      const user = auth.currentUser;
      if (!user) return showError("Not signed in.");
      const total = window.cart.reduce((s, it) => s + it.price * it.quantity, 0);
      const order = {
        userId: user.uid,
        items: window.cart,
        total,
        status: "pending",
        createdAt: new Date()
      };
      appLog("place_order_attempt", { uid: user.uid, total, itemsCount: window.cart.length });
      db.collection("orders").add(order)
        .then(() => {
          appLog("place_order_success", { uid: user.uid, total });
          alert("Order placed!");
          window.cart = [];
          renderCart();
          loadOrdersForUser();
        })
        .catch(err => {
          appLog("place_order_failed", { error: err.message });
          showError("Order failed: " + err.message);
        });
    });

    function loadProducts() {
      const productList = document.getElementById("productList");
      productList.innerHTML = "Loading...";
      db.collection("products").orderBy("createdAt", "desc").get()
        .then(snap => {
          productList.innerHTML = "";
          if (snap.empty) productList.innerHTML = "<p>No products available.</p>";
          snap.forEach(doc => {
            const d = doc.data();
            const div = document.createElement("div");
            div.className = "listRow";
            div.innerHTML = `<strong>${escapeHtml(d.name)}</strong> - ₹${d.price.toFixed(2)} 
              <button onclick="addToCart('${doc.id}','${escapeAttr(d.name)}',${d.price})">Add</button>`;
            productList.appendChild(div);
          });
        })
        .catch(err => showError("Failed to load products: " + err.message));
    }

    function loadOrdersForUser() {
      const list = document.getElementById("orderList");
      const user = auth.currentUser;
      if (!user) return;
      list.innerHTML = "Loading...";
      db.collection("orders").where("userId", "==", user.uid).orderBy("createdAt", "desc").get()
        .then(snap => {
          list.innerHTML = "";
          if (snap.empty) list.innerHTML = "<p>No orders yet.</p>";
          snap.forEach(doc => {
            const d = doc.data();
            const div = document.createElement("div");
            div.className = "listRow";
            div.innerHTML = `
              <p><strong>Order ID:</strong> ${doc.id}</p>
              <p>Total: ₹${(d.total || 0).toFixed(2)}</p>
              <p>Status: ${d.status || "pending"}</p>
              <hr/>`;
            list.appendChild(div);
          });
        })
        .catch(err => showError("Failed to load orders: " + err.message));
    }

    function renderCart() {
      const cartList = document.getElementById("cartList");
      const cartTotal = document.getElementById("cartTotal");
      if (!cartList || !cartTotal) return;
      if (!window.cart.length) {
        cartList.innerHTML = "<p>Cart empty</p>";
        cartTotal.textContent = "0.00";
        return;
      }
      cartList.innerHTML = "";
      let total = 0;
      window.cart.forEach(it => {
        const div = document.createElement("div");
        div.className = "listRow";
        div.innerHTML = `${escapeHtml(it.name)} - ₹${it.price.toFixed(2)} x ${it.quantity}`;
        cartList.appendChild(div);
        total += it.price * it.quantity;
      });
      cartTotal.textContent = total.toFixed(2);
    }
  }

  // ---------- Utilities
  function showError(msg) {
    console.error(msg);
    const banner = document.getElementById("errorBanner");
    if (banner) {
      banner.textContent = msg;
      banner.style.display = "block";
      setTimeout(() => banner.style.display = "none", 6000);
    } else {
      alert(msg);
    }
  }

  function escapeHtml(s) {
    if (!s) return "";
    return s.replace(/[&<>"']/g, function (m) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m];
    });
  }
  function escapeAttr(s) { return (s || "").replace(/'/g, "\\'").replace(/"/g, '\\"'); }

})();
