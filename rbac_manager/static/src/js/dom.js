/* @odoo-module */

/**
 * Minimal DOM wrapper. Odoo 20 no longer ships jQuery: this implements the small
 * part of its API that the RBAC screens use.
 */
class DomCollection {
    constructor(elements) {
        this.elements = [...new Set(elements.filter(Boolean))];
        this.elements.forEach((el, index) => (this[index] = el));
    }

    get length() {
        return this.elements.length;
    }

    each(fn) {
        this.elements.forEach((el, index) => fn.call(el, index, el));
        return this;
    }

    map(fn) {
        const values = this.elements.map((el, index) => fn.call(el, index, el));
        return {get: () => values};
    }

    find(selector) {
        return new DomCollection(this.elements.flatMap((el) => [...el.querySelectorAll(selector)]));
    }

    closest(selector) {
        return new DomCollection(this.elements.map((el) => el.closest?.(selector)));
    }

    filter(selector) {
        return new DomCollection(this.elements.filter((el) => el.matches(selector)));
    }

    last() {
        return new DomCollection(this.elements.slice(-1));
    }

    attr(name) {
        return this.elements[0]?.getAttribute(name) ?? undefined;
    }

    data(name) {
        return this.elements[0]?.dataset[name];
    }

    prop(name, value) {
        const values = typeof name === "object" ? name : {[name]: value};
        return this.each((_, el) => Object.assign(el, values));
    }

    val(value) {
        if (value === undefined) {
            return this.elements[0]?.value;
        }
        return this.each((_, el) => (el.value = value));
    }

    text(value) {
        return this.each((_, el) => (el.textContent = value));
    }

    html(value) {
        return this.each((_, el) => (el.innerHTML = value));
    }

    empty() {
        return this.html("");
    }

    addClass(name) {
        return this.each((_, el) => el.classList.add(name));
    }

    removeClass(name) {
        return this.each((_, el) => el.classList.remove(name));
    }

    toggleClass(name) {
        return this.each((_, el) => el.classList.toggle(name));
    }

    show() {
        return this.each((_, el) => (el.style.display = "block"));
    }

    hide() {
        return this.each((_, el) => (el.style.display = "none"));
    }

    focus() {
        this.elements[0]?.focus();
        return this;
    }

    /** Delegated listener; binding the same event and selector again replaces it. */
    on(type, selector, handler) {
        return this.off(type, selector).each((_, el) => {
            const listener = (ev) => {
                const target = ev.target.closest?.(selector);
                if (target && el.contains(target)) {
                    handler.call(target, ev);
                }
            };
            el.__rbacListeners ||= {};
            el.__rbacListeners[`${type} ${selector}`] = listener;
            el.addEventListener(type, listener);
        });
    }

    off(type, selector) {
        return this.each((_, el) => {
            const key = `${type} ${selector}`;
            const listener = el.__rbacListeners?.[key];
            if (listener) {
                el.removeEventListener(type, listener);
                delete el.__rbacListeners[key];
            }
        });
    }
}

export function $(target) {
    if (typeof target === "string") {
        return new DomCollection([...document.querySelectorAll(target)]);
    }
    return new DomCollection([target]);
}
