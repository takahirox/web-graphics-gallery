// Static nave, packed in depth-first order for stackless GPU ray queries.
namespace {
enum Material { Branch, Limestone, Basalt, Brass, Apse, Disc, Inlay };
struct Vec {
    float x, y, z;
    float axis(int i) const { return i == 0 ? x : i == 1 ? y : z; }
    Vec operator+(Vec v) const { return {x + v.x, y + v.y, z + v.z}; }
    Vec operator-(Vec v) const { return {x - v.x, y - v.y, z - v.z}; }
};
struct Node {
    Vec low;
    float escape; // first row outside this subtree
    Vec high;
    float material;
    float halfWidth, halfHeight, cosine, sine;
};
static_assert(sizeof(Node) == 12 * sizeof(float));

constexpr int capacity = 256;
Node shapes[capacity], tree[2 * capacity - 1];
int count, rows;

void add(Material m, Vec center, Vec half, float c = 1, float s = 0) {
    if (count == capacity) __builtin_trap();
    Vec extent{__builtin_fabsf(c) * half.x + __builtin_fabsf(s) * half.y,
               __builtin_fabsf(s) * half.x + __builtin_fabsf(c) * half.y, half.z};
    shapes[count++] = {center - extent, 0, center + extent, float(m), half.x, half.y, c, s};
}

void nave() {
    add(Apse, {0, 7, -14}, {10, 8, .3f});
    add(Basalt, {0, -.62f, 0}, {10, .2f, 15});
    for (int side = -1; side <= 1; side += 2) {
        float d = float(side);
        add(Limestone, {d * 6.9f, -.18f, 0}, {2.8f, .34f, 14});
        add(Brass, {d * 4.18f, .17f, 0}, {.055f, .025f, 14});
        add(Limestone, {d * 8, 1.4f, 0}, {.3f, 1.8f, 14});
        add(Basalt, {d * 8, 12, 0}, {.3f, 3, 14});
        for (int bay = -3; bay <= 3; ++bay) {
            float z = 4.f * bay;
            add(Limestone, {d * 6, 5, z}, {.86f, 5, .60f});
            add(Limestone, {d * 5.15f, 4, z}, {.32f, 4, .46f});
            add(Brass, {d * 4.83f, 4, z}, {.025f, 4, .055f});
            add(Limestone, {d * 5.7f, .48f, z}, {1.17f, .42f, .84f});
            add(Brass, {d * 5.7f, .92f, z}, {1.14f, .035f, .81f});
            // Inclined voussoirs rise from the piers to meet over the central aisle.
            add(Limestone, {d * 2.6f, 10, z}, {3.55f, .43f, .54f}, .8f, -d * .6f);
            add(Brass, {d * 2.36f, 9.64f, z}, {3.09f, .035f, .07f}, .8f, -d * .6f);
            add(Limestone, {d * 8, 6, z}, {.45f, 4, 1.22f});
        }
    }
    add(Disc, {0, .02f, 0}, {2.5f, .19f, 2.5f});
    add(Inlay, {0, .235f, 0}, {2.27f, .025f, 2.27f});
    add(Disc, {0, .34f, 0}, {2.14f, .08f, 2.14f});
    add(Inlay, {0, .44f, 0}, {.92f, .025f, .92f});
}

float min(float a, float b) { return a < b ? a : b; }
float max(float a, float b) { return a > b ? a : b; }
float key(const Node& n, int axis) { return (n.low + n.high).axis(axis); }

void split(int start, int end) {
    Node& node = tree[rows++];
    node = shapes[start];
    if (end - start > 1) {
        node.material = Branch;
        for (int i = start + 1; i < end; ++i) {
            Vec a = shapes[i].low, b = shapes[i].high;
            node.low = {min(node.low.x,a.x), min(node.low.y,a.y), min(node.low.z,a.z)};
            node.high = {max(node.high.x,b.x), max(node.high.y,b.y), max(node.high.z,b.z)};
        }
        Vec size = node.high - node.low;
        int axis = size.x > size.y ? 0 : 1;
        if (size.z > size.axis(axis)) axis = 2;
        // Tiny, bounded input. Stable ordering keeps equal-centre trim together.
        for (int i = start + 1; i < end; ++i) {
            Node item = shapes[i];
            int j = i;
            while (j > start && key(item, axis) < key(shapes[j-1], axis)) {
                shapes[j] = shapes[j-1];
                --j;
            }
            shapes[j] = item;
        }
        int middle = (start + end) / 2;
        split(start, middle);
        split(middle, end);
    }
    node.escape = float(rows);
}
}

extern "C" int build() {
    count = rows = 0;
    nave();
    split(0, count);
    return rows;
}
extern "C" const Node* nodes() { return tree; }
