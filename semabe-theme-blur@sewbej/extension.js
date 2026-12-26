const UUID = "semabe-theme-blur@sewbej";

const GLib = imports.gi.GLib;
const Gio = imports.gi.Gio;
const St = imports.gi.St;
const Main = imports.ui.main;
const PopupMenu = imports.ui.popupMenu;
const Settings = imports.ui.settings;
const Clutter = imports.gi.Clutter;

const STYLE_DELAY_MS = 20;   // Lets a newly added menu actor finish its initial allocation
const CLOSE_CLEANUP_MS = 300; // Matches the menu close animation

const THEME_MAP = {
    'Semabe Azure': 'azure',
    'Semabe Mint': 'mint',
    'Semabe Cinnamon': 'cinnamon',
    'Semabe Nordic': 'nordic',
    'Semabe Crimson': 'crimson',
    'Semabe Steel': 'steel',
    'Semabe Falcon': 'falcon',
    'Semabe Violet': 'violet',
    'Semabe Grey': 'grey'
};

const NO_SHADE = "noSemabeShade";

class SemabeGlassDesigner {
    constructor(metadata) {
        this.metadata = metadata;

        // IDs of all active GLib timers, cleaned up in destroy()
        this._sources = new Set();
        // Pending one-shot redraws, keyed by actor
        this._redrawSources = new Map();

        this._settings = new Settings.ExtensionSettings(this, metadata.uuid);

        this._desktopSettings = new Gio.Settings({
            schema_id: 'org.cinnamon.theme'
        });
        this._updateGlassShadeFromTheme(this._desktopSettings.get_string('name'));

        this._themeHandlerId = this._desktopSettings.connect('changed::name', () => {
            this._updateGlassShadeFromTheme(this._desktopSettings.get_string('name'));
            this._updateColorClassesOnExisting();
        });

        this._uiGroupSignalId = 0;
        this._origPopupMenuOpen = null;
        this._origPopupMenuClose = null;
        this._origNotifyUpdate = null;

        this._bindSettings();
        this._updatePatches();
    }

    /* ---------------------------- Helpers ---------------------------- */

    // Timer tracked by the extension, so destroy() can stop it
    _addSource(priority, interval, callback) {
        let id = 0;
        id = GLib.timeout_add(priority, interval, () => {
            let result = GLib.SOURCE_REMOVE;
            try {
                result = callback();
            } catch (e) {
                logError(e, UUID);
            }
            if (result !== GLib.SOURCE_CONTINUE)
                this._sources.delete(id);
            return result;
        });
        this._sources.add(id);
        return id;
    }

    _removeSource(id) {
        if (id && this._sources.delete(id))
            GLib.source_remove(id);
    }

    // Coalesces redraw requests into a single idle callback per actor.
    // A periodic blur refresh loop is deliberately avoided: in Cinnamon 6.8
    // repainting a blurred actor every frame leaks the temporary blur
    // surface, so an expanded submenu (larger blurred area) can allocate
    // gigabytes within seconds while it is left open.
    _requestRedraw(actor) {
        if (!this._isAlive(actor) || this._redrawSources.has(actor)) return;

        let id = 0;
        id = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            if (this._redrawSources.get(actor) === id)
                this._redrawSources.delete(actor);
            this._sources.delete(id);

            if (!this._isAlive(actor) || !actor.visible) return GLib.SOURCE_REMOVE;
            try {
                if (typeof actor.get_stage === 'function' && !actor.get_stage())
                    return GLib.SOURCE_REMOVE;
                actor.queue_redraw();
            } catch (e) {
                // Actor was disposed between the checks
            }
            return GLib.SOURCE_REMOVE;
        });
        this._sources.add(id);
        this._redrawSources.set(actor, id);
    }

    _disconnectStyleHandler(actor) {
        if (!actor || !actor._semabeStyleNotifyId) return;
        try {
            actor.disconnect(actor._semabeStyleNotifyId);
        } catch (e) {
            // Actor or handler is already gone
        }
        actor._semabeStyleNotifyId = 0;
    }

    _clearMenuStyle(actor) {
        if (!this._isAlive(actor)) return;
        this._disconnectStyleHandler(actor);
        this._removeStylerClassesOnly(actor);
        actor.set_style(null);
    }

    _isAlive(actor) {
        try {
            return !!actor && !(actor.is_finalized && actor.is_finalized());
        } catch (e) {
            return false;
        }
    }

    _isMenuActor(actor) {
        let hasMenuClass = false;
        try {
            hasMenuClass = !!actor.has_style_class_name &&
                (actor.has_style_class_name('popup-menu') || actor.has_style_class_name('menu'));
        } catch (e) {
            hasMenuClass = false;
        }
        return hasMenuClass || actor.toString().toLowerCase().includes('menu');
    }

    _isNotificationActor(actor) {
        return actor.toString().includes('Notification');
    }

    _getPanels() {
        if (Main.panelManager && typeof Main.panelManager.getPanels === 'function')
            return Main.panelManager.getPanels().filter(p => p && p.actor);
        if (typeof Main.getPanels === 'function')
            return Main.getPanels().filter(p => p && p.actor);
        return [];
    }

    _bumpmap(name) {
        if (!name || name === 'none')
            return 'none';
        return `url("${this.metadata.path}/refraction/${name}")`;
    }

    /* ---------------------------- Settings --------------------------- */

    _bindSettings() {
        const bindings = [
            ["backgd-blur-menus", "backgdBlurMenus"],
            ["backgd-blur-panels", "backgdBlurPanels"],
            ["backgd-blur-notifications", "backgdBlurNotifications"],
            ["surface-style-menus", "surfaceStyleMenus"],
            ["surface-style-notifications", "surfaceStyleNotifications"],
            ["backgd-blur-strength-menus", "bgBlurStrengthMenus"],
            ["margin-popup-menus", "marginPopupMenus"],
            ["light-refraction-menus", "lightRefractionMenus"],
            ["backgd-blur-strength-notifications", "bgBlurStrengthNotifications"],
            ["light-refraction-notifications", "lightRefractionNotifications"]
        ];
        bindings.forEach(([key, prop]) => this._settings.bind(key, prop));

        this._settings.connect("changed::surface-style-menus", () => this._updateColorClassesOnExisting());
        this._settings.connect("changed::surface-style-notifications", () => this._updateColorClassesOnExisting());
        this._settings.connect("changed::backgd-blur-menus", () => this._updatePatches());
        this._settings.connect("changed::backgd-blur-panels", () => this._updatePatches());
        this._settings.connect("changed::backgd-blur-notifications", () => this._updatePatches());
    }

    btn_website_pressed() {
        Gio.app_info_launch_default_for_uri("https://www.cinnamon-look.org/p/2025684", null);
    }
    btn_issue_pressed() {
        Gio.app_info_launch_default_for_uri("https://github.com/sewbej/semabe/issues", null);
    }
    btn_donate_pressed() {
        Gio.app_info_launch_default_for_uri("https://ko-fi.com/sewbej", null);
    }

    _updateGlassShadeFromTheme(themeName) {
        this.glassShade = NO_SHADE;
        for (let key in THEME_MAP) {
            if (themeName.includes(key)) {
                this.glassShade = THEME_MAP[key];
                break;
            }
        }
    }

    _updatePatches() {
        // Menus
        if (this.backgdBlurMenus) {
            this._patchPopupMenu();
            this._patchAllMenus();
        } else {
            this._unpatchPopupMenu();
            this._unpatchAllMenus();
            Main.uiGroup.get_children().forEach(actor => {
                if (this._isMenuActor(actor)) {
                    this._removeStylerClassesOnly(actor);
                    actor.set_style(null);
                }
            });
        }

        // Panels: active only when BOTH the panels and menus switches are on
        if (this.backgdBlurPanels && this.backgdBlurMenus) {
            this._patchPanels();
        } else {
            this._unpatchPanels();
        }

        // Notifications
        if (this.backgdBlurNotifications) {
            this._patchNotifications();
        } else {
            this._unpatchNotifications();
            Main.uiGroup.get_children().forEach(actor => {
                if (this._isNotificationActor(actor)) {
                    this._removeStylerClassesOnly(actor);
                    actor.set_style(null);
                }
            });
        }

        this._updateColorClassesOnExisting();
    }

    /* -------------------------- Style classes ------------------------ */

    _applyColorClass(actor, baseName, style) {
        if (!actor || typeof actor.add_style_class_name !== 'function') return;

        this._removeStylerClassesOnly(actor);

        // "disabled" = current theme's own style; without a Semabe theme there is no matching CSS
        if (style && style !== "disabled" && this.glassShade !== NO_SHADE)
            actor.add_style_class_name(`${baseName}-${style}-${this.glassShade}`);

        actor.queue_redraw();
    }

    _applyColorClassMenus(actor, baseName) {
        this._applyColorClass(actor, baseName, this.surfaceStyleMenus);
    }

    _applyColorClassNotifications(actor, baseName) {
        this._applyColorClass(actor, baseName, this.surfaceStyleNotifications);
    }

    // Removes only this extension's classes (prefix "semabe-blur-")
    _removeStylerClassesOnly(actor) {
        if (!actor || typeof actor.get_style_class_name !== 'function') return;

        let currentClasses = actor.get_style_class_name() || "";
        currentClasses.split(/\s+/).forEach(cls => {
            if (cls && cls.startsWith('semabe-blur-'))
                actor.remove_style_class_name(cls);
        });
    }

    _updateColorClassesOnExisting() {
        Main.uiGroup.get_children().forEach(actor => {
            if (!this._isAlive(actor)) return;

            this._removeStylerClassesOnly(actor);

            if (this.backgdBlurMenus && this._isMenuActor(actor))
                this._applyColorClassMenus(actor, 'semabe-blur-popup');

            if (this.backgdBlurNotifications && this._isNotificationActor(actor))
                this._applyColorClassNotifications(actor, 'semabe-blur-notification');
        });

        if (this.backgdBlurPanels && this.backgdBlurMenus) {
            this._getPanels().forEach(panel => {
                this._applyColorClassMenus(panel.actor, 'semabe-blur-popup');
            });
        }
    }

    /* ----------------------------- Panels ---------------------------- */

    _patchPanels() {
        this._getPanels().forEach(panel => {
            let actor = panel.actor;

            // Only the style class is applied; the panel's inline style is left untouched
            this._applyColorClassMenus(actor, 'semabe-blur-popup');
        });
    }

    _unpatchPanels() {
        this._getPanels().forEach(panel => {
            this._removeStylerClassesOnly(panel.actor);
        });
    }

    /* ----------------------------- Menus ----------------------------- */

    // Styles any menu-like actor added to uiGroup (not only PopupMenu instances)
    _patchAllMenus() {
        if (this._uiGroupSignalId) return;
        this._uiGroupSignalId = Main.uiGroup.connect('actor-added', (container, actor) => {
            if (!this._isMenuActor(actor)) return;
            this._addSource(GLib.PRIORITY_DEFAULT, STYLE_DELAY_MS, () => {
                this._styleGenericMenu(actor);
                return GLib.SOURCE_REMOVE;
            });
        });
    }

    _applyMenuInlineStyle(actor, withMargin) {
        if (!this._isAlive(actor)) return;
        let style = `
            background-blur: ${this.bgBlurStrengthMenus}px;
            background-bumpmap: ${this._bumpmap(this.lightRefractionMenus)};
        `;
        if (withMargin)
            style += `margin: ${this.marginPopupMenus}px;`;
        actor.set_style(style);
    }

    _styleGenericMenu(actor) {
        if (!this._isAlive(actor)) return;

        this._applyColorClassMenus(actor, 'semabe-blur-popup');
        this._applyMenuInlineStyle(actor, false);

        // Re-apply if something else clears the inline style (one handler per actor)
        this._disconnectStyleHandler(actor);
        actor._semabeStyleNotifyId = actor.connect('notify::style', () => {
            if (!this._isAlive(actor) || !actor.visible || actor.get_style()) return;
            if (!this.backgdBlurMenus) return;
            this._applyColorClassMenus(actor, 'semabe-blur-popup');
            this._applyMenuInlineStyle(actor, false);
        });

        // One delayed redraw after the actor is allocated; no continuous repaint
        this._requestRedraw(actor);
    }

    _unpatchAllMenus() {
        if (this._uiGroupSignalId) {
            Main.uiGroup.disconnect(this._uiGroupSignalId);
            this._uiGroupSignalId = 0;
        }
        Main.uiGroup.get_children().forEach(actor => {
            if (this._isMenuActor(actor))
                this._clearMenuStyle(actor);
        });
    }

    _patchPopupMenu() {
        if (this._origPopupMenuOpen) return;
        let self = this;
        this._origPopupMenuOpen = PopupMenu.PopupMenu.prototype.open;
        this._origPopupMenuClose = PopupMenu.PopupMenu.prototype.close;

        PopupMenu.PopupMenu.prototype.open = function(animate) {
            // The open animation is disabled on purpose: with it, the first menu
            // opening crashes Cinnamon 6.8 (SIGABRT) while the inline style is applied.
            self._origPopupMenuOpen.call(this, false);

            // Cancel a pending close cleanup if the menu is reopened quickly
            if (this._semabeCloseTimerId) {
                self._removeSource(this._semabeCloseTimerId);
                this._semabeCloseTimerId = 0;
            }

            self._applyColorClassMenus(this.actor, 'semabe-blur-popup');
            self._applyMenuInlineStyle(this.actor, true);

            // Sub-pixel offset of the menu and its inner box (cancel each other out)
            this.actor.set_translation(0.6, 0, 0.6);
            if (this.box) this.box.set_translation(-0.6, 0, -0.6);

            // The menu repaints naturally when its contents or submenus change.
            // Do not keep forcing redraws while it is open.
            self._requestRedraw(this.actor);
        };

        PopupMenu.PopupMenu.prototype.close = function(animate) {
            if (this._semabeCloseTimerId) {
                self._removeSource(this._semabeCloseTimerId);
                this._semabeCloseTimerId = 0;
            }

            if (!animate) {
                self._clearMenuStyle(this.actor);
            } else {
                // Wait for the close animation to finish before clearing the style
                this._semabeCloseTimerId = self._addSource(GLib.PRIORITY_DEFAULT, CLOSE_CLEANUP_MS, () => {
                    this._semabeCloseTimerId = 0;
                    if (!this.isOpen)
                        self._clearMenuStyle(this.actor);
                    return GLib.SOURCE_REMOVE;
                });
            }
            self._origPopupMenuClose.call(this, animate);
        };
    }

    _unpatchPopupMenu() {
        if (this._origPopupMenuOpen) {
            PopupMenu.PopupMenu.prototype.open = this._origPopupMenuOpen;
            PopupMenu.PopupMenu.prototype.close = this._origPopupMenuClose;
            this._origPopupMenuOpen = null;
            this._origPopupMenuClose = null;
        }
    }

    /* -------------------------- Notifications ------------------------ */

    _patchNotifications() {
        const MessageTray = imports.ui.messageTray;
        if (this._origNotifyUpdate) return;

        let self = this;
        this._origNotifyUpdate = MessageTray.Notification.prototype.update;

        MessageTray.Notification.prototype.update = function(title, banner, params) {
            let res = self._origNotifyUpdate.call(this, title, banner, params);
            if (this.actor) self._styleNotificationActor(this.actor);
            return res;
        };
    }

    _styleNotificationActor(actor) {
        if (!this._isAlive(actor)) return;

        actor.set_style(`
            background-color: transparent !important;
            background-blur: ${this.bgBlurStrengthNotifications}px;
            background-bumpmap: ${this._bumpmap(this.lightRefractionNotifications)};
            margin: 0px !important;
        `);

        this._addSource(GLib.PRIORITY_DEFAULT, 50, () => {
            if (this._isAlive(actor))
                this._applyColorClassNotifications(actor, 'semabe-blur-notification');
            return GLib.SOURCE_REMOVE;
        });

        // One redraw is enough for the blur to pick up its new content; a
        // continuous repaint loop leaks blur surfaces on Cinnamon 6.8.
        this._requestRedraw(actor);
    }

    _unpatchNotifications() {
        const MessageTray = imports.ui.messageTray;
        if (this._origNotifyUpdate) {
            MessageTray.Notification.prototype.update = this._origNotifyUpdate;
            this._origNotifyUpdate = null;
        }
    }

    /* ----------------------------- Cleanup --------------------------- */

    destroy() {
        if (this._themeHandlerId) {
            this._desktopSettings.disconnect(this._themeHandlerId);
            this._themeHandlerId = 0;
        }

        this._unpatchPopupMenu();
        this._unpatchNotifications();
        this._unpatchAllMenus();
        this._unpatchPanels();

        Main.uiGroup.get_children().forEach(actor => {
            if (!this._isAlive(actor)) return;

            this._removeStylerClassesOnly(actor);

            if (this._isMenuActor(actor) || this._isNotificationActor(actor))
                actor.set_style(null);
        });

        // Stop all remaining timers and idle redraws
        Array.from(this._redrawSources.values()).forEach(id => this._removeSource(id));
        this._redrawSources.clear();
        Array.from(this._sources).forEach(id => this._removeSource(id));

        this._settings.finalize();
    }
}

let styler = null;
let savedMetadata = null;

var Callbacks = {
    btn_website_pressed: function() {
        this.btn_website_pressed();
    },
    btn_issue_pressed: function() {
        this.btn_issue_pressed();
    },
    btn_donate_pressed: function() {
        this.btn_donate_pressed();
    },
};

function init(metadata) {
    savedMetadata = metadata;
}

function enable() {
    styler = new SemabeGlassDesigner(savedMetadata);

    let boundCallbacks = {};
    Object.keys(Callbacks).forEach(k => {
        boundCallbacks[k] = Callbacks[k].bind(styler);
    });

    return boundCallbacks;
}

function disable() {
    if (styler) {
        styler.destroy();
        styler = null;
    }
}
