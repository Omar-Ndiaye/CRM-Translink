const STORAGE_KEY = "translink-crm-v1";
const SUPABASE_URL = "https://hkshjolfuifqjyafimaz.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_DNz8EPEJp3jT7Z_EQ0rP-Q_jdjv46lI";

const STATUS = ["Nouveau", "Contacté", "Qualifié", "Proposition", "Négociation", "Gagné", "Perdu"];
const PIPELINE_STATUS = ["Qualifié", "Proposition", "Négociation", "Gagné"];
const ACTIVITY_TYPES = {
  "Appel": "☎",
  "E-mail": "✉",
  "Réunion": "◎",
  "Note": "≡"
};

const crmSupabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
let currentUser = null;
let state = loadState();
let activeTaskFilter = "open";
let pendingContactImport = null;
let passwordRecovery = false;
let authInitialized = false;

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved && Array.isArray(saved.contacts) && Array.isArray(saved.activities) && Array.isArray(saved.tasks)) {
      return saved;
    }
  } catch (error) {
    console.error("Impossible de lire les données locales", error);
  }
  return { contacts: [], activities: [], tasks: [] };
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (error) {
    showToast("Impossible d’enregistrer les données", true);
    console.error(error);
  }
  persistCloudState().catch((error) => {
    showToast("Impossible de synchroniser les données", true);
    console.error(error);
  });
}

async function persistCloudState() {
  if (!currentUser) return;
  const { error } = await crmSupabase.from("crm_state").upsert({
    user_id: currentUser.id,
    state,
    updated_at: new Date().toISOString()
  }, { onConflict: "user_id" });
  if (error) throw error;
}

function syncAuthButton() {
  const button = $("#authButton");
  if (!button) return;
  button.textContent = currentUser ? "Déconnexion" : "Connexion";
  button.title = currentUser?.email || "Se connecter";
}

function showApp() {
  $("#authPage").hidden = true;
  $("#appShell").hidden = false;
  renderAll();
}

function showLoginPage(signUp = false) {
  $("#authPage").hidden = false;
  $("#appShell").hidden = true;
  setAuthMode(signUp);
}

function setAuthMode(signUp) {
  const signInTab = $("#signinTab");
  const signUpTab = $("#signupTab");
  signInTab.classList.toggle("active", !signUp);
  signUpTab.classList.toggle("active", signUp);
  signInTab.setAttribute("aria-selected", String(!signUp));
  signUpTab.setAttribute("aria-selected", String(signUp));
  $("#authTitle").textContent = signUp ? "Créez votre compte" : "Connexion à votre compte";
  $("#authSubtitle").textContent = signUp ? "Votre espace CRM personnel vous attend." : "Accédez à votre CRM personnel.";
  $("#authSubmit").textContent = signUp ? "Créer mon compte" : "Se connecter";
  $("#authPassword").autocomplete = signUp ? "new-password" : "current-password";
  $("#authError").hidden = true;
  $("#authForm").dataset.mode = signUp ? "signup" : "signin";
}

function getAuthRedirectUrl() {
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  return url.toString();
}

function isPasswordRecoveryLink() {
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const queryParams = new URLSearchParams(window.location.search);
  return hashParams.get("type") === "recovery" || queryParams.get("type") === "recovery";
}

function isEmailConfirmationLink() {
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const queryParams = new URLSearchParams(window.location.search);
  return hashParams.get("type") === "signup" || queryParams.get("type") === "signup"
    || hashParams.get("confirmation") === "success" || queryParams.get("confirmation") === "success";
}

function clearAuthCallbackUrl() {
  const url = new URL(window.location.href);
  url.hash = "";
  ["code", "type", "confirmation", "access_token", "refresh_token", "expires_in", "expires_at", "token_type", "flowId"].forEach((key) => url.searchParams.delete(key));
  try {
    window.history.replaceState({}, document.title, `${url.pathname}${url.search}`);
  } catch (error) {
    console.error("Impossible de nettoyer l’URL d’authentification", error);
  }
}

async function loadCloudState() {
  if (!currentUser) {
    state = { contacts: [], activities: [], tasks: [] };
    renderAll();
    return;
  }
  const { data, error } = await crmSupabase
    .from("crm_state")
    .select("state")
    .eq("user_id", currentUser.id)
    .maybeSingle();
  if (error) throw error;
  state = data?.state || { contacts: [], activities: [], tasks: [] };
  if (!data) await persistCloudState();
  renderAll();
}

async function initializeCloud() {
  const recoveryLink = isPasswordRecoveryLink();
  const confirmationLink = isEmailConfirmationLink();
  const { data, error } = await crmSupabase.auth.getSession();
  if (error) throw error;
  currentUser = data.session?.user || currentUser;
  syncAuthButton();
  if (passwordRecovery || recoveryLink) {
    showLoginPage(false);
    if (currentUser) showPasswordResetForm();
    else showToast("Ce lien de réinitialisation est invalide ou expiré. Demande un nouveau lien.", true);
    authInitialized = true;
    return;
  }
  if (confirmationLink) {
    const hasConfirmationSession = Boolean(currentUser);
    if (currentUser) {
      try {
        const { error: signOutError } = await crmSupabase.auth.signOut({ scope: "local" });
        if (signOutError) console.error(signOutError);
      } catch (signOutError) {
        console.error(signOutError);
      }
    }
    currentUser = null;
    state = { contacts: [], activities: [], tasks: [] };
    clearAuthCallbackUrl();
    showLoginPage(false);
    $("#authSubtitle").textContent = hasConfirmationSession
      ? "Adresse e-mail confirmée. Connecte-toi avec ton mot de passe."
      : "Connecte-toi avec ton mot de passe.";
    showToast(hasConfirmationSession ? "Adresse e-mail confirmée. Connecte-toi." : "Connecte-toi avec ton mot de passe.");
    authInitialized = true;
    return;
  }
  if (currentUser) {
    await loadCloudState();
    showApp();
  } else {
    state = { contacts: [], activities: [], tasks: [] };
    showLoginPage(false);
  }
  authInitialized = true;
}

async function submitAuthentication(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const formData = new FormData(form);
  const email = formData.get("email").trim();
  const password = formData.get("password");
  const signUp = form.dataset.mode === "signup";
  const errorBox = $("#authError");
  const submit = $("#authSubmit");
  errorBox.hidden = true;
  submit.disabled = true;
  submit.textContent = signUp ? "Création…" : "Connexion…";
  try {
    const result = signUp
      ? await crmSupabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: `${getAuthRedirectUrl()}?confirmation=success` }
        })
      : await crmSupabase.auth.signInWithPassword({ email, password });
    if (result.error) throw result.error;
    if (signUp && !result.data.session) {
      errorBox.textContent = "Compte créé. Vérifiez votre e-mail pour confirmer votre adresse.";
      errorBox.hidden = false;
      return;
    }
    currentUser = result.data.user || result.data.session?.user || null;
    syncAuthButton();
    await loadCloudState();
    showApp();
    showToast(signUp ? "Compte créé" : "Connexion réussie");
  } catch (error) {
    errorBox.textContent = error.message || "Connexion impossible";
    errorBox.hidden = false;
    console.error(error);
  } finally {
    submit.disabled = false;
    submit.textContent = signUp ? "Créer mon compte" : "Se connecter";
  }
}

function uid() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#039;"
  })[char]);
}

function formatDate(value) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(value));
}

function formatDateTime(value) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function formatCurrency(value) {
  return new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(Number(value) || 0) + " FCFA";
}

function relativeDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(date);
  target.setHours(0, 0, 0, 0);
  const diff = Math.round((target - today) / 86400000);
  if (diff === 0) return "Aujourd’hui";
  if (diff === 1) return "Demain";
  if (diff === -1) return "Hier";
  if (diff < 0) return `Il y a ${Math.abs(diff)} j`;
  return `Dans ${diff} j`;
}

function isOverdue(task) {
  return !task.done && task.dueDate && new Date(task.dueDate + "T23:59:59") < new Date();
}

function getContact(id) {
  return state.contacts.find((contact) => contact.id === id);
}

function getContactName(id) {
  return getContact(id)?.name || "Prospect supprimé";
}

function initials(name) {
  return String(name || "?").split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
}

function showToast(message, error = false) {
  const toast = document.createElement("div");
  toast.className = `toast${error ? " error" : ""}`;
  toast.textContent = message;
  $("#toastContainer").appendChild(toast);
  setTimeout(() => toast.remove(), 3200);
}

function openPage(pageName) {
  $$(".page").forEach((page) => page.classList.toggle("active", page.id === `page-${pageName}`));
  $$(".nav-item").forEach((item) => item.classList.toggle("active", item.dataset.page === pageName));
  const labels = {
    dashboard: ["Tableau de bord", "Vue d’ensemble de votre prospection"],
    contacts: ["Prospects", "Votre portefeuille de clients potentiels"],
    pipeline: ["Opportunités", "Suivez votre pipeline commercial"],
    activities: ["Activités", "Historique des appels, e-mails et rencontres"],
    tasks: ["Tâches & relances", "Ne manquez aucune opportunité"],
    settings: ["Paramètres & sauvegarde", "Gérez vos données locales"]
  };
  $("#pageTitle").textContent = labels[pageName][0];
  $("#pageSubtitle").textContent = labels[pageName][1];
  $("#sidebar").classList.remove("open");
  if (pageName === "dashboard") renderDashboard();
  if (pageName === "contacts") renderContacts();
  if (pageName === "pipeline") renderPipeline();
  if (pageName === "activities") renderActivities();
  if (pageName === "tasks") renderTasks();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderAll() {
  renderCounts();
  renderDashboard();
  renderContacts();
  renderPipeline();
  renderActivities();
  renderTasks();
}

function renderCounts() {
  $("#contactCount").textContent = state.contacts.length;
  $("#taskCount").textContent = state.tasks.filter((task) => !task.done).length;
}

function renderDashboard() {
  const now = new Date();
  $("#todayDate").textContent = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(now);
  $("#todayGreeting").textContent = now.getHours() < 18 ? "Votre journée de prospection" : "Votre soirée de prospection";

  const active = state.contacts.filter((contact) => !["Gagné", "Perdu"].includes(contact.status));
  const opportunities = state.contacts.filter((contact) => PIPELINE_STATUS.includes(contact.status));
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const monthActivities = state.activities.filter((item) => new Date(item.createdAt) >= monthStart);
  const openTasks = state.tasks.filter((task) => !task.done);
  const overdue = openTasks.filter(isOverdue);

  $("#statContacts").textContent = active.length;
  $("#statContactsTrend").textContent = `${state.contacts.length} prospects au total`;
  $("#statOpportunities").textContent = opportunities.length;
  $("#statPipelineValue").textContent = `${formatCurrency(opportunities.reduce((sum, contact) => sum + Number(contact.value || 0), 0))} estimés`;
  $("#statActivities").textContent = monthActivities.length;
  $("#statCalls").textContent = `${monthActivities.filter((item) => item.type === "Appel").length} appels effectués`;
  $("#statTasks").textContent = openTasks.length;
  $("#statOverdue").textContent = `${overdue.length} en retard`;

  const recent = [...state.activities].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 5);
  $("#recentActivities").innerHTML = recent.length ? recent.map((item) => `
    <div class="activity-row">
      <div class="activity-badge">${ACTIVITY_TYPES[item.type] || "•"}</div>
      <div class="activity-info"><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(getContactName(item.contactId))} · ${escapeHtml(item.description || "Sans détail")}</span></div>
      <span class="activity-time">${relativeDate(item.createdAt)}</span>
    </div>`).join("") : emptyInline("Aucune activité", "Ajoutez votre premier appel ou e-mail.");

  const tasks = [...state.tasks].filter((task) => !task.done).sort((a, b) => (a.dueDate || "9999") > (b.dueDate || "9999") ? 1 : -1).slice(0, 5);
  $("#upcomingTasks").innerHTML = tasks.length ? tasks.map((task) => `
    <div class="task-row">
      <button class="task-check" aria-label="Marquer terminée" data-task-done="${task.id}"></button>
      <div class="task-info"><strong>${escapeHtml(task.title)}</strong><span>${escapeHtml(getContactName(task.contactId))}</span></div>
      <span class="task-date ${isOverdue(task) ? "overdue" : ""}">${relativeDate(task.dueDate)}</span>
    </div>`).join("") : emptyInline("Aucune tâche", "Votre liste de relances est vide.");

  $("#pipelineBars").innerHTML = PIPELINE_STATUS.map((status) => {
    const count = opportunities.filter((contact) => contact.status === status).length;
    const max = Math.max(...PIPELINE_STATUS.map((name) => opportunities.filter((contact) => contact.status === name).length), 1);
    return `<div class="pipeline-bar"><div class="pipeline-bar-track"><div class="pipeline-bar-fill" style="width:${Math.max(8, count / max * 100)}%"></div></div><strong>${count}</strong><span>${status}</span></div>`;
  }).join("");
}

function emptyInline(title, text) {
  return `<div class="empty-state" style="padding:24px 10px"><h3>${title}</h3><p>${text}</p></div>`;
}

function renderContacts() {
  const query = ($("#contactSearch").value || "").toLowerCase();
  const status = $("#statusFilter").value;
  const source = $("#sourceFilter").value;
  const contacts = state.contacts.filter((contact) => {
    const haystack = [contact.name, contact.company, contact.phone, contact.email].join(" ").toLowerCase();
    return haystack.includes(query) && (!status || contact.status === status) && (!source || contact.source === source);
  }).sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));

  $("#contactTable").innerHTML = contacts.map((contact) => {
    const activities = state.activities.filter((item) => item.contactId === contact.id).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const task = state.tasks.filter((item) => item.contactId === contact.id && !item.done).sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999"))[0];
    return `<tr>
      <td><div class="contact-name"><div class="avatar">${escapeHtml(initials(contact.name))}</div><div><strong>${escapeHtml(contact.name)}</strong><span>${escapeHtml(contact.role || "Fonction non renseignée")}</span></div></div></td>
      <td><strong>${escapeHtml(contact.company || "—")}</strong><span class="muted">${escapeHtml(contact.source || "")}</span></td>
      <td><div class="contact-detail"><strong>${escapeHtml(contact.phone || "—")}</strong><span>${escapeHtml(contact.email || "—")}</span></div></td>
      <td><span class="status-pill ${contact.status.toLowerCase()}">${escapeHtml(contact.status)}</span></td>
      <td>${activities.length ? `${escapeHtml(activities[0].type)} · ${formatDate(activities[0].createdAt)}` : "<span class='muted'>Aucune</span>"}</td>
      <td>${task ? `${escapeHtml(task.title)}<br><span class="muted">${relativeDate(task.dueDate)}</span>` : "<span class='muted'>Aucune</span>"}</td>
      <td><div class="row-actions"><button class="row-action" data-contact-view="${contact.id}" title="Voir">◉</button><button class="row-action" data-contact-edit="${contact.id}" title="Modifier">✎</button><button class="row-action" data-contact-delete="${contact.id}" title="Supprimer">×</button></div></td>
    </tr>`;
  }).join("");
  $("#contactEmpty").classList.toggle("hidden", contacts.length > 0);
}

function renderPipeline() {
  const statuses = ["Qualifié", "Proposition", "Négociation", "Gagné"];
  $("#pipelineBoard").innerHTML = statuses.map((status) => {
    const contacts = state.contacts.filter((contact) => contact.status === status).sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
    return `<section class="pipeline-column">
      <div class="pipeline-column-head"><strong>${status}</strong><span>${contacts.length}</span></div>
      ${contacts.length ? contacts.map((contact) => `
        <article class="pipeline-card">
          <h4>${escapeHtml(contact.company || contact.name)}</h4>
          <p>${escapeHtml(contact.name)} · ${escapeHtml(contact.role || "Contact")}</p>
          <div class="pipeline-card-footer"><strong>${formatCurrency(contact.value)}</strong><button class="row-action" data-contact-view="${contact.id}" title="Voir">◉</button></div>
        </article>`).join("") : `<div class="empty-state" style="padding:35px 10px"><p>Aucune opportunité</p></div>`}
    </section>`;
  }).join("");
}

function renderActivities() {
  const query = ($("#activitySearch").value || "").toLowerCase();
  const type = $("#activityTypeFilter").value;
  const activities = state.activities.filter((item) => {
    const haystack = [item.title, item.description, getContactName(item.contactId)].join(" ").toLowerCase();
    return haystack.includes(query) && (!type || item.type === type);
  }).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  $("#activityPageList").innerHTML = activities.length ? activities.map((item) => `
    <div class="activity-page-row">
      <div class="activity-badge">${ACTIVITY_TYPES[item.type] || "•"}</div>
      <div class="activity-page-main"><strong>${escapeHtml(item.title)}</strong><p>${escapeHtml(item.description || "Sans détail")}</p><small>${escapeHtml(getContactName(item.contactId))} · ${formatDateTime(item.createdAt)}</small></div>
      <div class="row-actions"><button class="row-action" data-activity-delete="${item.id}" title="Supprimer">×</button></div>
    </div>`).join("") : emptyInline("Aucune activité", "Ajoutez un appel, un e-mail ou une réunion.");
}

function renderTasks() {
  const tasks = state.tasks.filter((task) => {
    if (activeTaskFilter === "open") return !task.done;
    if (activeTaskFilter === "overdue") return isOverdue(task);
    return task.done;
  }).sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999"));

  $("#openTaskCount").textContent = state.tasks.filter((task) => !task.done).length;
  $("#overdueTaskCount").textContent = state.tasks.filter(isOverdue).length;
  $("#doneTaskCount").textContent = state.tasks.filter((task) => task.done).length;
  $("#taskPageList").innerHTML = tasks.length ? tasks.map((task) => `
    <div class="task-page-row ${task.done ? "done" : ""}">
      <button class="task-check ${task.done ? "done" : ""}" data-task-done="${task.id}">${task.done ? "✓" : ""}</button>
      <div class="task-page-info"><strong>${escapeHtml(task.title)}</strong><span>${escapeHtml(getContactName(task.contactId))}${task.description ? ` · ${escapeHtml(task.description)}` : ""}</span></div>
      <span class="task-page-date ${isOverdue(task) ? "overdue" : ""}">${task.dueDate ? formatDate(task.dueDate) : "Sans date"}</span>
      <div class="row-actions"><button class="row-action" data-task-delete="${task.id}" title="Supprimer">×</button></div>
    </div>`).join("") : emptyInline("Aucune tâche", "Cette liste est vide.");
}

function openModal(title, eyebrow, content, onSubmit) {
  $("#modalTitle").textContent = title;
  $("#modalEyebrow").textContent = eyebrow;
  $("#modalForm").innerHTML = content;
  $("#modalBackdrop").hidden = false;
  $("#modalForm").onsubmit = (event) => {
    event.preventDefault();
    onSubmit(new FormData(event.currentTarget));
  };
  setTimeout(() => $("#modalForm input:not([type='hidden']), #modalForm select, #modalForm textarea")?.focus(), 50);
}

function closeModal() {
  $("#modalBackdrop").hidden = true;
  $("#modalForm").onsubmit = null;
}

function showForgotPasswordForm() {
  const email = $("#authEmail")?.value || "";
  openModal("Mot de passe oublié", "Récupération", `
    <div class="form-grid">
      <div class="form-group full">
        <label for="recoveryEmail">Adresse e-mail</label>
        <input id="recoveryEmail" name="email" type="email" required autocomplete="email" value="${escapeHtml(email)}" placeholder="vous@exemple.com">
      </div>
      <p class="form-error" id="recoveryError" role="alert" hidden></p>
      <div class="form-actions full">
        <button type="button" class="secondary-button" data-modal-cancel>Annuler</button>
        <button type="submit" class="primary-button">Envoyer le lien</button>
      </div>
    </div>`, async (formData) => {
    const errorBox = $("#recoveryError");
    const submit = $("#modalForm button[type='submit']");
    const email = String(formData.get("email") || "").trim();
    errorBox.hidden = true;
    submit.disabled = true;
    submit.textContent = "Envoi…";
    try {
      const { error } = await crmSupabase.auth.resetPasswordForEmail(email, {
        redirectTo: getAuthRedirectUrl()
      });
      if (error) throw error;
      closeModal();
      showToast("Si un compte correspond à cette adresse, un e-mail de réinitialisation a été envoyé.");
    } catch (error) {
      errorBox.textContent = error.message || "Impossible d’envoyer le lien de réinitialisation.";
      errorBox.hidden = false;
    } finally {
      submit.disabled = false;
      submit.textContent = "Envoyer le lien";
    }
  });
}

function showPasswordResetForm() {
  if (!currentUser) {
    showLoginPage(false);
    showToast("Ce lien de réinitialisation est invalide ou expiré. Demande un nouveau lien.", true);
    return;
  }
  openModal("Choisir un nouveau mot de passe", "Récupération", `
    <div class="form-grid">
      <div class="form-group full">
        <label for="recoveryPassword">Nouveau mot de passe</label>
        <input id="recoveryPassword" name="password" type="password" required minlength="6" autocomplete="new-password" placeholder="Au moins 6 caractères">
      </div>
      <div class="form-group full">
        <label for="recoveryPasswordConfirm">Confirmer le mot de passe</label>
        <input id="recoveryPasswordConfirm" name="confirmPassword" type="password" required minlength="6" autocomplete="new-password" placeholder="Répète le mot de passe">
      </div>
      <p class="form-error" id="recoveryResetError" role="alert" hidden></p>
      <div class="form-actions full">
        <button type="button" class="secondary-button" data-modal-cancel>Annuler</button>
        <button type="submit" class="primary-button">Mettre à jour</button>
      </div>
    </div>`, async (formData) => {
    const errorBox = $("#recoveryResetError");
    const submit = $("#modalForm button[type='submit']");
    const password = String(formData.get("password") || "");
    const confirmation = String(formData.get("confirmPassword") || "");
    errorBox.hidden = true;
    if (password.length < 6) {
      errorBox.textContent = "Le mot de passe doit contenir au moins 6 caractères.";
      errorBox.hidden = false;
      return;
    }
    if (password !== confirmation) {
      errorBox.textContent = "Les deux mots de passe ne correspondent pas.";
      errorBox.hidden = false;
      return;
    }
    submit.disabled = true;
    submit.textContent = "Mise à jour…";
    try {
      const { error } = await crmSupabase.auth.updateUser({ password });
      if (error) throw error;
      passwordRecovery = false;
      clearAuthCallbackUrl();
      closeModal();
      try {
        await loadCloudState();
        showApp();
      } catch (loadError) {
        showLoginPage(false);
        console.error(loadError);
      }
      showToast("Mot de passe mis à jour");
    } catch (error) {
      errorBox.textContent = error.message || "Impossible de mettre à jour le mot de passe. Demande un nouveau lien.";
      errorBox.hidden = false;
    } finally {
      submit.disabled = false;
      submit.textContent = "Mettre à jour";
    }
  });
}

function contactOptions(selected = "") {
  return state.contacts.map((contact) => `<option value="${contact.id}" ${contact.id === selected ? "selected" : ""}>${escapeHtml(contact.name)} — ${escapeHtml(contact.company || "Sans société")}</option>`).join("");
}

function showContactForm(contact = null) {
  const value = (key) => contact?.[key] || "";
  openModal(contact ? "Modifier le prospect" : "Nouveau prospect", contact ? "Prospect" : "Ajouter", `
    <div class="form-grid">
      <div class="form-group"><label for="contactName">Nom complet *</label><input id="contactName" name="name" required value="${escapeHtml(value("name"))}" placeholder="Ex. Awa Diallo"></div>
      <div class="form-group"><label for="contactCompany">Société</label><input id="contactCompany" name="company" value="${escapeHtml(value("company"))}" placeholder="Ex. Dakar Transport"></div>
      <div class="form-group"><label for="contactRole">Fonction</label><input id="contactRole" name="role" value="${escapeHtml(value("role"))}" placeholder="Ex. Responsable achats"></div>
      <div class="form-group"><label for="contactPhone">Téléphone</label><input id="contactPhone" name="phone" value="${escapeHtml(value("phone"))}" placeholder="+221 ..."></div>
      <div class="form-group"><label for="contactEmail">E-mail</label><input id="contactEmail" name="email" type="email" value="${escapeHtml(value("email"))}" placeholder="nom@societe.com"></div>
      <div class="form-group"><label for="contactStatus">Statut *</label><select id="contactStatus" name="status" required>${STATUS.map((status) => `<option ${value("status") === status ? "selected" : ""}>${status}</option>`).join("")}</select></div>
      <div class="form-group"><label for="contactSource">Source</label><select id="contactSource" name="source">${["Prospection directe", "Référence", "LinkedIn", "Salon / événement", "Site web", "Autre"].map((source) => `<option ${value("source") === source ? "selected" : ""}>${source}</option>`).join("")}</select></div>
      <div class="form-group"><label for="contactValue">Valeur estimée (FCFA)</label><input id="contactValue" name="value" type="number" min="0" value="${escapeHtml(value("value"))}" placeholder="0"></div>
      <div class="form-group full"><label for="contactNotes">Notes</label><textarea id="contactNotes" name="notes" placeholder="Informations utiles, besoins, contraintes…">${escapeHtml(value("notes"))}</textarea></div>
      <div class="form-actions full"><button type="button" class="secondary-button" data-modal-cancel>Annuler</button><button type="submit" class="primary-button">${contact ? "Enregistrer" : "Ajouter le prospect"}</button></div>
    </div>`, (formData) => {
      const record = {
        name: formData.get("name").trim(),
        company: formData.get("company").trim(),
        role: formData.get("role").trim(),
        phone: formData.get("phone").trim(),
        email: formData.get("email").trim(),
        status: formData.get("status"),
        source: formData.get("source"),
        value: Number(formData.get("value")) || 0,
        notes: formData.get("notes").trim(),
        updatedAt: new Date().toISOString()
      };
      if (!record.name) return showToast("Le nom est obligatoire", true);
      if (contact) {
        Object.assign(contact, record);
      } else {
        state.contacts.push({ id: uid(), createdAt: new Date().toISOString(), ...record });
      }
      saveState(); closeModal(); renderAll(); showToast(contact ? "Prospect modifié" : "Prospect ajouté");
    });
}

function showActivityForm() {
  if (!state.contacts.length) return showToast("Ajoutez d’abord un prospect", true);
  openModal("Nouvelle activité", "Suivi", `
    <div class="form-grid">
      <div class="form-group full"><label for="activityContact">Prospect *</label><select id="activityContact" name="contactId" required>${contactOptions()}</select></div>
      <div class="form-group"><label for="activityType">Type *</label><select id="activityType" name="type" required>${Object.keys(ACTIVITY_TYPES).map((type) => `<option>${type}</option>`).join("")}</select></div>
      <div class="form-group"><label for="activityDate">Date *</label><input id="activityDate" name="date" type="datetime-local" required value="${toLocalInput(new Date())}"></div>
      <div class="form-group full"><label for="activityTitle">Objet *</label><input id="activityTitle" name="title" required placeholder="Ex. Appel de qualification"></div>
      <div class="form-group full"><label for="activityDescription">Compte rendu</label><textarea id="activityDescription" name="description" placeholder="Résultat, besoins exprimés, prochaines étapes…"></textarea></div>
      <div class="form-actions full"><button type="button" class="secondary-button" data-modal-cancel>Annuler</button><button type="submit" class="primary-button">Ajouter l’activité</button></div>
    </div>`, (formData) => {
      state.activities.push({
        id: uid(), contactId: formData.get("contactId"), type: formData.get("type"),
        title: formData.get("title").trim(), description: formData.get("description").trim(),
        createdAt: new Date(formData.get("date")).toISOString()
      });
      const contact = getContact(formData.get("contactId"));
      if (contact) contact.updatedAt = new Date().toISOString();
      saveState(); closeModal(); renderAll(); showToast("Activité enregistrée");
    });
}

function showTaskForm() {
  if (!state.contacts.length) return showToast("Ajoutez d’abord un prospect", true);
  openModal("Nouvelle tâche", "Relance", `
    <div class="form-grid">
      <div class="form-group full"><label for="taskTitle">Titre *</label><input id="taskTitle" name="title" required placeholder="Ex. Relancer par téléphone"></div>
      <div class="form-group full"><label for="taskContact">Prospect *</label><select id="taskContact" name="contactId" required>${contactOptions()}</select></div>
      <div class="form-group"><label for="taskDate">Échéance</label><input id="taskDate" name="dueDate" type="date" value="${new Date(Date.now() + 86400000).toISOString().slice(0,10)}"></div>
      <div class="form-group"><label for="taskPriority">Priorité</label><select id="taskPriority" name="priority"><option>Normale</option><option>Haute</option><option>Basse</option></select></div>
      <div class="form-group full"><label for="taskDescription">Détails</label><textarea id="taskDescription" name="description" placeholder="Informations complémentaires…"></textarea></div>
      <div class="form-actions full"><button type="button" class="secondary-button" data-modal-cancel>Annuler</button><button type="submit" class="primary-button">Ajouter la tâche</button></div>
    </div>`, (formData) => {
      state.tasks.push({
        id: uid(), contactId: formData.get("contactId"), title: formData.get("title").trim(),
        dueDate: formData.get("dueDate"), priority: formData.get("priority"),
        description: formData.get("description").trim(), done: false, createdAt: new Date().toISOString()
      });
      saveState(); closeModal(); renderAll(); showToast("Tâche ajoutée");
    });
}

function showContactDetail(contact) {
  const activities = state.activities.filter((item) => item.contactId === contact.id).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const tasks = state.tasks.filter((item) => item.contactId === contact.id);
  openModal(contact.name, "Fiche prospect", `
    <div class="detail-grid">
      <div class="detail-item"><span>Société</span><strong>${escapeHtml(contact.company || "—")}</strong></div>
      <div class="detail-item"><span>Fonction</span><strong>${escapeHtml(contact.role || "—")}</strong></div>
      <div class="detail-item"><span>Téléphone</span><strong>${escapeHtml(contact.phone || "—")}</strong></div>
      <div class="detail-item"><span>E-mail</span><strong>${escapeHtml(contact.email || "—")}</strong></div>
      <div class="detail-item"><span>Statut</span><strong>${escapeHtml(contact.status)}</strong></div>
      <div class="detail-item"><span>Valeur estimée</span><strong>${formatCurrency(contact.value)}</strong></div>
      <div class="detail-item"><span>Source</span><strong>${escapeHtml(contact.source || "—")}</strong></div>
      <div class="detail-item"><span>Créé le</span><strong>${formatDate(contact.createdAt)}</strong></div>
      <div class="detail-item full"><span>Notes</span><strong>${escapeHtml(contact.notes || "Aucune note")}</strong></div>
    </div>
    <div class="form-actions">
      <button type="button" class="secondary-button" data-detail-edit="${contact.id}">Modifier</button>
      <button type="button" class="primary-button" data-detail-activity="${contact.id}">＋ Ajouter une activité</button>
    </div>
    <div style="margin-top:18px"><h3>Historique (${activities.length})</h3>${activities.length ? activities.slice(0,5).map((item) => `<p class="muted">${escapeHtml(item.type)} · ${escapeHtml(item.title)} · ${formatDate(item.createdAt)}</p>`).join("") : "<p class='muted'>Aucune activité.</p>"}
    <h3>Tâches (${tasks.length})</h3>${tasks.length ? tasks.map((task) => `<p class="muted">${task.done ? "✓" : "○"} ${escapeHtml(task.title)} · ${relativeDate(task.dueDate)}</p>`).join("") : "<p class='muted'>Aucune tâche.</p>"}</div>`,
    () => {});
  $("#modalForm").onsubmit = (event) => event.preventDefault();
}

function toLocalInput(date) {
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60000).toISOString().slice(0,16);
}

function confirmAction(message, callback) {
  if (window.confirm(message)) callback();
}

function deleteContact(id) {
  const contact = getContact(id);
  confirmAction(`Supprimer ${contact?.name || "ce prospect"} ? Les activités et tâches associées seront aussi supprimées.`, () => {
    state.contacts = state.contacts.filter((item) => item.id !== id);
    state.activities = state.activities.filter((item) => item.contactId !== id);
    state.tasks = state.tasks.filter((item) => item.contactId !== id);
    saveState(); closeModal(); renderAll(); showToast("Prospect supprimé");
  });
}

function exportData() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `translink-crm-${new Date().toISOString().slice(0,10)}.json`;
  link.click();
  URL.revokeObjectURL(url);
  showToast("Sauvegarde exportée");
}

function importData(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const imported = JSON.parse(reader.result);
      if (!Array.isArray(imported.contacts) || !Array.isArray(imported.activities) || !Array.isArray(imported.tasks)) throw new Error("Format invalide");
      state = imported;
      saveState(); renderAll(); showToast("Sauvegarde restaurée");
    } catch (error) {
      showToast("Fichier de sauvegarde invalide", true);
    }
  };
  reader.readAsText(file);
}

function clearImportError() {
  const errorBox = $("#importError");
  if (errorBox) {
    errorBox.hidden = true;
    errorBox.textContent = "";
  }
}

function showImportError(message) {
  const errorBox = $("#importError");
  if (errorBox) {
    errorBox.textContent = message;
    errorBox.hidden = false;
  } else {
    showToast(message, true);
  }
}

function setImportBusy(busy) {
  const confirmButton = $("#confirmImportButton");
  const googleButton = $("#loadGoogleSheetButton");
  if (confirmButton) confirmButton.disabled = busy || !pendingContactImport;
  if (googleButton) googleButton.disabled = busy;
}

function renderImportPreview() {
  if (!pendingContactImport) return;
  const mapping = window.CRMImport.detectMapping(pendingContactImport.headers);
  const mappingFields = window.CRMImport.fields.map((field) => `
    <div class="form-group">
      <label for="importMap${field.key}">${field.label}${field.required ? " *" : ""}</label>
      <select id="importMap${field.key}" name="map_${field.key}">
        <option value="">Ne pas importer</option>
        ${pendingContactImport.headers.map((header, index) => `<option value="${index}" ${mapping[field.key] === index ? "selected" : ""}>${escapeHtml(header)}</option>`).join("")}
      </select>
    </div>`).join("");
  const previewHeaders = pendingContactImport.headers.slice(0, 6).map((header, index) => ({ header, index }));
  const previewRows = pendingContactImport.rows.slice(0, 5);
  $("#importPreview").innerHTML = `
    <div class="import-preview-heading"><strong>Aperçu de l’import</strong><span>${pendingContactImport.rows.length} ligne(s) détectée(s)</span></div>
    <p class="import-help">${escapeHtml(pendingContactImport.label)} · Vérifiez la correspondance des colonnes ci-dessous.</p>
    <div class="import-mapping">${mappingFields}</div>
    <div class="table-scroll import-table-scroll">
      <table>
        <thead><tr>${previewHeaders.map(({ header }) => `<th>${escapeHtml(header)}</th>`).join("")}</tr></thead>
        <tbody>${previewRows.map((row) => `<tr>${previewHeaders.map(({ index }) => `<td>${escapeHtml(row[index] || "")}</td>`).join("")}</tr>`).join("")}</tbody>
      </table>
    </div>`;
  $("#importPreview").hidden = false;
  $("#confirmImportButton").disabled = false;
}

async function loadContactImportFile(file) {
  clearImportError();
  pendingContactImport = null;
  $("#importPreview").hidden = true;
  setImportBusy(true);
  try {
    const table = await window.CRMImport.parseImportFile(file);
    pendingContactImport = { ...table, label: file.name };
    renderImportPreview();
  } catch (error) {
    showImportError(error.message || "Impossible de lire ce fichier.");
    console.error(error);
  } finally {
    setImportBusy(false);
  }
}

async function loadGoogleSheet() {
  const input = $("#googleSheetUrl");
  const url = input?.value.trim();
  if (!url) return showImportError("Collez le lien d’une feuille Google Sheets publique.");
  clearImportError();
  pendingContactImport = null;
  $("#importPreview").hidden = true;
  setImportBusy(true);
  try {
    const table = await window.CRMImport.fetchGoogleSheet(url);
    pendingContactImport = { ...table, label: "Google Sheets" };
    renderImportPreview();
  } catch (error) {
    showImportError(error.message || "Impossible de charger cette feuille Google Sheets.");
    console.error(error);
  } finally {
    setImportBusy(false);
  }
}

function showContactImport() {
  pendingContactImport = null;
  openModal("Importer des prospects", "Base de données", `
    <div class="import-layout">
      <div class="form-group full">
        <label for="contactImportFileInput">Fichier Excel, LibreOffice, CSV ou JSON</label>
        <input class="import-file-input" id="contactImportFileInput" type="file" accept=".xlsx,.xls,.ods,.csv,.tsv,.json">
        <small class="import-help">XLSX, XLS, ODS, CSV, TSV ou JSON · 10 Mo maximum · 5 000 prospects par import. La première ligne doit contenir les en-têtes.</small>
      </div>
      <div class="import-divider"><span>ou importer depuis Google Sheets</span></div>
      <div class="form-group full">
        <label for="googleSheetUrl">Lien de la feuille publique</label>
        <div class="import-url-row">
          <input id="googleSheetUrl" type="url" placeholder="https://docs.google.com/spreadsheets/d/...">
          <button type="button" class="secondary-button" id="loadGoogleSheetButton">Charger</button>
        </div>
        <small class="import-help">Dans Google Sheets : Partager → Général → Toute personne avec le lien → Lecteur. Sinon, téléchargez la feuille en CSV.</small>
      </div>
      <div class="form-group full">
        <label for="importDuplicateMode">En cas de doublon</label>
        <select id="importDuplicateMode" name="duplicateMode">
          <option value="skip">Ignorer le doublon</option>
          <option value="add">Ajouter quand même</option>
        </select>
      </div>
      <div id="importPreview" class="import-preview" hidden></div>
      <p class="form-error" id="importError" role="alert" hidden></p>
      <div class="form-actions full">
        <button type="button" class="secondary-button" data-modal-cancel>Annuler</button>
        <button type="submit" class="primary-button" id="confirmImportButton" disabled>Importer les prospects</button>
      </div>
    </div>`, () => {});
  $("#modalForm").onsubmit = submitContactImport;
  $("#contactImportFileInput").addEventListener("change", (event) => {
    const file = event.target.files[0];
    if (file) loadContactImportFile(file);
  });
  $("#loadGoogleSheetButton").addEventListener("click", loadGoogleSheet);
  $("#googleSheetUrl").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      loadGoogleSheet();
    }
  });
}

function submitContactImport(event) {
  event.preventDefault();
  clearImportError();
  if (!pendingContactImport) return showImportError("Chargez d’abord un fichier ou une feuille Google Sheets.");
  const formData = new FormData(event.currentTarget);
  const mapping = {};
  window.CRMImport.fields.forEach((field) => {
    const value = formData.get(`map_${field.key}`);
    if (value !== "" && value !== null) mapping[field.key] = Number(value);
  });
  try {
    const result = window.CRMImport.rowsToContacts(pendingContactImport, mapping, state.contacts, {
      duplicateMode: formData.get("duplicateMode") || "skip"
    });
    if (!result.contacts.length) {
      if (result.duplicates) showImportError("Aucun nouveau prospect à importer : les lignes sont des doublons. Choisissez Ajouter quand même pour les inclure.");
      else showImportError("Aucune ligne valide. Vérifiez que le nom complet est renseigné et que les e-mails sont valides.");
      return;
    }
    const records = result.contacts.map((contact) => ({ id: uid(), ...contact }));
    state.contacts.push(...records);
    pendingContactImport = null;
    saveState();
    renderAll();
    closeModal();
    const skipped = result.duplicates + result.invalid;
    showToast(`${records.length} prospect(s) importé(s)${skipped ? ` · ${result.duplicates} doublon(s) et ${result.invalid} ligne(s) ignorée(s)` : ""}`);
  } catch (error) {
    showImportError(error.message || "Impossible d’importer ces prospects.");
  }
}

function wireEvents() {
  $$(".auth-tab").forEach((tab) => tab.addEventListener("click", () => setAuthMode(tab.dataset.authMode === "signup")));
  $("#authForm").addEventListener("submit", submitAuthentication);
  $("#forgotPasswordButton").addEventListener("click", showForgotPasswordForm);
  $$(".nav-item[data-page]").forEach((item) => item.addEventListener("click", () => openPage(item.dataset.page)));
  $$("[data-go]").forEach((item) => item.addEventListener("click", () => openPage(item.dataset.go)));
  $("#menuButton").addEventListener("click", () => $("#sidebar").classList.toggle("open"));
  $("#quickAddButton").addEventListener("click", () => showContactForm());
  $("#authButton").addEventListener("click", async () => {
    if (!currentUser) return showLoginPage(false);
    confirmAction("Se déconnecter ?", async () => {
      const { error } = await crmSupabase.auth.signOut();
      if (error) {
        showToast("Déconnexion impossible", true);
        console.error(error);
        return;
      }
      currentUser = null;
      state = { contacts: [], activities: [], tasks: [] };
      syncAuthButton();
      showLoginPage(false);
    });
  });
  $("#addContactButton").addEventListener("click", () => showContactForm());
  $("#importContactsButton").addEventListener("click", showContactImport);
  $("#settingsImportButton").addEventListener("click", showContactImport);
  $("#emptyAddContact").addEventListener("click", () => showContactForm());
  $("#pipelineAddButton").addEventListener("click", () => showContactForm());
  $("#addActivityButton").addEventListener("click", () => showActivityForm());
  $("#addActivityPageButton").addEventListener("click", () => showActivityForm());
  $("#addTaskButton").addEventListener("click", () => showTaskForm());
  $("#modalClose").addEventListener("click", closeModal);
  $("#modalBackdrop").addEventListener("click", (event) => { if (event.target === event.currentTarget) closeModal(); });
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeModal(); });

  $("#globalSearch").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      openPage("contacts");
      $("#contactSearch").value = event.currentTarget.value;
      renderContacts();
    }
  });
  ["contactSearch", "statusFilter", "sourceFilter"].forEach((id) => $(`#${id}`).addEventListener("input", renderContacts));
  ["activitySearch", "activityTypeFilter"].forEach((id) => $(`#${id}`).addEventListener("input", renderActivities));

  document.addEventListener("click", (event) => {
    const target = event.target;
    if (target.matches("[data-modal-cancel]")) closeModal();
    const contactView = target.closest("[data-contact-view]");
    if (contactView) showContactDetail(getContact(contactView.dataset.contactView));
    const contactEdit = target.closest("[data-contact-edit]");
    if (contactEdit) showContactForm(getContact(contactEdit.dataset.contactEdit));
    const contactDelete = target.closest("[data-contact-delete]");
    if (contactDelete) deleteContact(contactDelete.dataset.contactDelete);
    const activityDelete = target.closest("[data-activity-delete]");
    if (activityDelete) confirmAction("Supprimer cette activité ?", () => {
      state.activities = state.activities.filter((item) => item.id !== activityDelete.dataset.activityDelete);
      saveState(); renderAll(); showToast("Activité supprimée");
    });
    const taskDone = target.closest("[data-task-done]");
    if (taskDone) {
      const task = state.tasks.find((item) => item.id === taskDone.dataset.taskDone);
      if (task) { task.done = !task.done; saveState(); renderAll(); }
    }
    const taskDelete = target.closest("[data-task-delete]");
    if (taskDelete) confirmAction("Supprimer cette tâche ?", () => {
      state.tasks = state.tasks.filter((item) => item.id !== taskDelete.dataset.taskDelete);
      saveState(); renderAll(); showToast("Tâche supprimée");
    });
    const detailEdit = target.closest("[data-detail-edit]");
    if (detailEdit) showContactForm(getContact(detailEdit.dataset.detailEdit));
    const detailActivity = target.closest("[data-detail-activity]");
    if (detailActivity) {
      closeModal();
      showActivityForm();
      setTimeout(() => { $("#activityContact").value = detailActivity.dataset.detailActivity; }, 60);
    }
  });

  $$(".task-tab").forEach((tab) => tab.addEventListener("click", () => {
    activeTaskFilter = tab.dataset.taskFilter;
    $$(".task-tab").forEach((item) => item.classList.toggle("active", item === tab));
    renderTasks();
  }));

  $("#exportButton").addEventListener("click", exportData);
  $("#importButton").addEventListener("click", () => $("#importFile").click());
  $("#importFile").addEventListener("change", (event) => {
    if (event.target.files[0]) confirmAction("Importer cette sauvegarde ? Les données actuelles seront remplacées.", () => importData(event.target.files[0]));
    event.target.value = "";
  });
  $("#resetButton").addEventListener("click", () => confirmAction("Supprimer définitivement toutes les données ?", () => {
    state = { contacts: [], activities: [], tasks: [] };
    saveState(); renderAll(); showToast("Toutes les données ont été supprimées");
  }));
}

crmSupabase.auth.onAuthStateChange((event, session) => {
  if (event !== "PASSWORD_RECOVERY") return;
  passwordRecovery = true;
  currentUser = session?.user || currentUser;
  syncAuthButton();
  if (authInitialized) {
    showLoginPage(false);
    showPasswordResetForm();
  }
});

wireEvents();
renderAll();
initializeCloud().catch((error) => {
  showToast("Impossible de démarrer le stockage cloud", true);
  console.error(error);
  currentUser = null;
  showLoginPage(false);
});
