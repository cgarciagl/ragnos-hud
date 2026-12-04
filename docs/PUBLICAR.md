# Publicar Ragnos HUD en el directorio de plugins

Guía para enviar el plugin al directorio de Claude. El envío lo hace el dueño del repositorio desde su cuenta; nada de esto se hace solo.

## Ya está listo

- `.claude-plugin/plugin.json` con `name`, `displayName`, `version`, `description`, `author`, `license`, `homepage`, `repository`, `keywords` e `icon`.
- Icono cuadrado de 1024 px en `assets/icon.png`. El directorio solo lo toma **la primera vez** que se guarda o envía el plugin en el portal: si quieres otro, cámbialo antes.
- `README.md` de más de 40 palabras, con la sección de privacidad que pide el análisis de seguridad, y `LICENSE` (MIT).
- `claude plugin validate .` pasa sin avisos del directorio.
- Código fuente legible, sin dependencias de paquetes ni lanzadores (`npx`, `uvx`…), sin red ni credenciales.

## Pasos

1. Comprueba que el repositorio es público y que tu cuenta de GitHub está conectada en claude.ai con permiso de push.
2. Abre <https://claude.ai/directory/manage>, pulsa **Submit new** y elige **Plugin bundle**.
3. **Source**: repositorio `cgarciagl/ragnos-hud`, ruta del plugin vacía (está en la raíz) y rama `main`. Pulsa **Validate**.
4. **Listing details**: se rellena solo con `plugin.json` y el README.
5. **Data handling**, respuestas sugeridas:
   - ¿Lee o guarda datos personales? No. Solo guarda, en el almacén local de Claude Code, la hora y el porcentaje de uso del límite de 5 h de la última hora.
   - ¿Envía datos a otros servicios? No. No usa la red.
   - ¿Cuánto tiempo guarda los datos? Las lecturas de más de una hora se descartan.
   - ¿Está pensado para menores de 18 años? No.
6. **Compliance**: un correo de contacto y las cuatro casillas.
7. **Review and submit**: deja **GitHub push webhook** para que cada versión nueva de `main` llegue sola. Activar **Auto-publish** es opcional; sin él, cada versión espera tu **Publish**.

Cada versión debe subir `version` en `plugin.json`, cosa que la CI ya exige.

Referencias: [lista previa al envío](https://claude.com/docs/plugins/pre-submission-checklist) y [cómo enviar](https://claude.com/docs/plugins/submit).
