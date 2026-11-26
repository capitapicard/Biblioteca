# Mi biblioteca

App web (PWA) para tener la lista de los libros de casa en el iPhone.

**Abrir:** https://capitapicard.github.io/Biblioteca/ → en Safari, Compartir › *Añadir a pantalla de inicio*.

- Los datos se guardan solo en el dispositivo (IndexedDB). Haz copias desde el menú ⋯ › Exportar copia.
- Búsqueda por ISBN con Google Books y Open Library; escáner con la cámara (BarcodeDetector o ZXing, en `vendor/`, licencia Apache 2.0).
- Al publicar cambios, sube `VERSION` en `sw.js`.
