# Portal de certificados con QR

Este proyecto permite:

- Subir certificados en PDF desde un panel privado.
- Registrar nombre, curso, fecha, DNI/documento, horas e institución.
- Generar un código único para cada certificado.
- Generar un QR automáticamente.
- Generar un QR que abre directamente el PDF del certificado.
- Mantener una página pública de verificación opcional.
- Permitir la descarga del certificado desde el panel o desde la página de verificación.

## Cómo probar en tu computadora

1. Instala Node.js.
2. Abre esta carpeta en Visual Studio Code.
3. Abre la terminal y ejecuta:

```bash
npm install
```

4. Luego ejecuta:

```bash
npm start
```

5. Abre en Chrome:

```text
http://localhost:3000
```

6. Panel privado:

```text
http://localhost:3000/admin
```

Usuario:

```text
admin
```

Contraseña:

```text
123456
```

## Importante antes de publicar

Cambia la contraseña usando variables de entorno:

```bash
ADMIN_USER=admin
ADMIN_PASSWORD=TU_CONTRASEÑA_SEGURA
BASE_URL=https://tudominio.com
npm start
```

El QR usa la variable `BASE_URL`. Cuando publiques la página en internet, debes poner tu dominio real.

En esta versión, el QR apunta directamente a:

```text
https://tudominio.com/pdf/CODIGO-DEL-CERTIFICADO
```

Al escanearlo, se abre directamente el PDF en Chrome o en el navegador del celular.

## Estructura

```text
portal_certificados_qr/
├── public/
│   ├── inicio.html
│   └── style.css
├── uploads/
│   ├── certificados/
│   └── qr/
├── data/
│   └── certificados.json
├── server.js
├── package.json
└── README.md
```

## Recomendación

Para uso profesional conviene agregar:

- Inicio de sesión más seguro.
- Base de datos real.
- Copias de seguridad.
- Dominio propio.
- Certificados SSL.
- Roles de administrador.
- Diseño institucional.
