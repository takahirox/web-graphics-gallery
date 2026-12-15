#version 300 es
precision highp float;
uniform sampler2D frame;
uniform vec2 size;
out vec4 color;

vec3 linearColor(vec2 uv) {
    vec3 x = texture(frame,uv).rgb;
    return x*x/max(vec3(.025),1.-x*x);
}
void main() {
    vec2 uv = gl_FragCoord.xy/size;
    vec3 x = linearColor(uv);
    vec3 glow = vec3(0.);
    for (int i=0;i<8;i++) {
        float a = float(i)*2.4;
        vec2 off = vec2(cos(a),sin(a))*float(i+2)*1.6/size;
        glow += max(linearColor(uv+off)-1.,0.);
    }
    x += .012*glow;
    x *= 1.04-1.28*dot(uv-.5,uv-.5);
    vec3 film = (x*(2.51*x+.03))/(x*(2.43*x+.59)+.14);
    color = vec4(pow(clamp(film,0.,1.),vec3(.4545)),1.);
}
